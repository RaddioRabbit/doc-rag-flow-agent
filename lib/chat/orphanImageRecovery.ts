import path from "node:path"

import type {
  ImageReferenceCatalog,
  ImageReferenceCatalogEntry,
} from "./imageReferences"
import { getTitleSignatureDistance } from "./imageTitleSignature"
import { dividerSignaturesMatch } from "./imageLayoutSignature"

type ListFilesFn = (prefix: string) => Promise<Array<{ name: string }>>
type DownloadFileFn = (path: string) => Promise<Buffer>
type GetParsedImagePathFn = (documentId: string, imageName: string) => string
type GetPublicImageUrlFn = (documentId: string, imagePath: string) => string
type GetImageSizeFn = (
  buffer: Buffer
) => Promise<{ width: number; height: number } | null>
type GetImageLayoutSignatureFn = (buffer: Buffer) => Promise<number[] | null>
type GetImageTitleSignatureFn = (buffer: Buffer) => Promise<string | null>

export interface OrphanImageRecoveryDeps {
  listFiles: ListFilesFn
  downloadFile: DownloadFileFn
  getParsedImagePath: GetParsedImagePathFn
  getPublicImageUrl: GetPublicImageUrlFn
  getImageSize: GetImageSizeFn
  getImageLayoutSignature?: GetImageLayoutSignatureFn
  getImageTitleSignature?: GetImageTitleSignatureFn
}

const IMAGE_FILE_PATTERN = /\.(png|jpe?g|gif|webp)$/i
const MAX_WIDTH_DIFF_RATIO = 0.08
const MAX_TITLE_SIGNATURE_DISTANCE = 0.2
const MIN_TITLE_DISTANCE_GAP = 0.04

function isImageFileName(name: string): boolean {
  return IMAGE_FILE_PATTERN.test(name)
}

function getFileNameFromUrl(url: string): string {
  try {
    return path.basename(new URL(url).pathname)
  } catch {
    return path.basename(url)
  }
}

function cloneCatalogEntry(
  entry: ImageReferenceCatalogEntry
): ImageReferenceCatalogEntry {
  return {
    captions: new Set(entry.captions),
    headings: new Set(entry.headings),
    texts: new Set(entry.texts),
  }
}

function hasUsableLayoutSignature(signature: number[] | null): boolean {
  return Array.isArray(signature) && signature.length > 0
}

function hasUsableTitleSignature(signature: string | null): boolean {
  return typeof signature === "string" && signature.length > 0
}

export async function supplementCatalogWithOrphanContinuationImages(
  documentId: string,
  catalog: ImageReferenceCatalog,
  referencedUrls: string[],
  deps: OrphanImageRecoveryDeps
): Promise<ImageReferenceCatalog> {
  const referencedGroups = new Set<string>()
  for (const url of referencedUrls) {
    const groups = catalog.urlToReferenceGroups.get(url) ?? new Set<string>()
    for (const group of groups) {
      if (group.startsWith("表")) referencedGroups.add(group)
    }
  }

  if (referencedGroups.size === 0) return catalog

  const listed = await deps.listFiles(`${documentId}/parsed/images/`)
  const allImageUrls = listed
    .map((entry) => entry.name.trim())
    .filter(isImageFileName)
    .map((name) => deps.getPublicImageUrl(documentId, name))

  const knownUrls = new Set(catalog.imageMetaByUrl.keys())
  const orphanUrls = allImageUrls.filter((url) => !knownUrls.has(url))
  if (orphanUrls.length === 0) return catalog

  const sizeCache = new Map<string, { width: number; height: number } | null>()
  const signatureCache = new Map<string, number[] | null>()
  const titleSignatureCache = new Map<string, string | null>()
  const getSize = async (url: string) => {
    if (sizeCache.has(url)) return sizeCache.get(url) ?? null
    const fileName = getFileNameFromUrl(url)
    const buffer = await deps.downloadFile(
      deps.getParsedImagePath(documentId, fileName)
    )
    const size = await deps.getImageSize(buffer)
    sizeCache.set(url, size)
    return size
  }
  const getLayoutSignature = async (url: string) => {
    if (!deps.getImageLayoutSignature) return null
    if (signatureCache.has(url)) return signatureCache.get(url) ?? null
    const fileName = getFileNameFromUrl(url)
    const buffer = await deps.downloadFile(
      deps.getParsedImagePath(documentId, fileName)
    )
    const signature = await deps.getImageLayoutSignature(buffer)
    signatureCache.set(url, signature)
    return signature
  }
  const getTitleSignature = async (url: string) => {
    if (!deps.getImageTitleSignature) return null
    if (titleSignatureCache.has(url)) return titleSignatureCache.get(url) ?? null
    const fileName = getFileNameFromUrl(url)
    const buffer = await deps.downloadFile(
      deps.getParsedImagePath(documentId, fileName)
    )
    const signature = await deps.getImageTitleSignature(buffer)
    titleSignatureCache.set(url, signature)
    return signature
  }

  const nextImageMetaByUrl = new Map(catalog.imageMetaByUrl)
  const nextUrlToReferenceGroups = new Map(catalog.urlToReferenceGroups)
  const nextReferenceGroupToUrls = new Map(catalog.referenceGroupToUrls)
  const eligibleGroups: Array<{
    group: string
    primaryWidth: number
    primarySignature: number[]
    titleSignature: string | null
  }> = []

  for (const [group, groupedUrls] of nextReferenceGroupToUrls.entries()) {
    if (!group.startsWith("表") || groupedUrls.length !== 1) continue

    const primaryUrl = groupedUrls[0]
    const primarySize = await getSize(primaryUrl)
    if (!primarySize?.width) continue

    const primarySignature = await getLayoutSignature(primaryUrl)
    if (
      deps.getImageLayoutSignature &&
      !hasUsableLayoutSignature(primarySignature)
    ) {
      continue
    }

    const titleSignature = await getTitleSignature(primaryUrl)
    if (
      deps.getImageTitleSignature &&
      !hasUsableTitleSignature(titleSignature)
    ) {
      continue
    }

    eligibleGroups.push({
      group,
      primaryWidth: primarySize.width,
      primarySignature: primarySignature ?? [],
      titleSignature: titleSignature ?? null,
    })
  }

  for (const orphanUrl of orphanUrls) {
    const orphanSize = await getSize(orphanUrl)
    if (!orphanSize?.width) continue

    const orphanSignature = await getLayoutSignature(orphanUrl)
    if (
      deps.getImageLayoutSignature &&
      !hasUsableLayoutSignature(orphanSignature)
    ) {
      continue
    }

    const orphanTitleSignature = await getTitleSignature(orphanUrl)
    const candidates = eligibleGroups
      .map((candidate) => {
        const widthDiffRatio =
          Math.abs(orphanSize.width - candidate.primaryWidth) /
          candidate.primaryWidth
        if (widthDiffRatio > MAX_WIDTH_DIFF_RATIO) return null
        if (
          !dividerSignaturesMatch(
            candidate.primarySignature,
            orphanSignature ?? null
          )
        ) {
          return null
        }

        return {
          group: candidate.group,
          widthDiffRatio,
          titleDistance:
            hasUsableTitleSignature(candidate.titleSignature) &&
            hasUsableTitleSignature(orphanTitleSignature)
              ? getTitleSignatureDistance(
                  candidate.titleSignature,
                  orphanTitleSignature
                )
              : null,
        }
      })
      .filter((candidate): candidate is {
        group: string
        widthDiffRatio: number
        titleDistance: number | null
      } => candidate !== null)
      .sort((left, right) => {
        if (
          left.titleDistance !== null &&
          right.titleDistance !== null &&
          left.titleDistance !== right.titleDistance
        ) {
          return left.titleDistance - right.titleDistance
        }
        return left.widthDiffRatio - right.widthDiffRatio
      })

    if (candidates.length === 0) continue

    if (candidates.length !== 1) {
      const titleRankedCandidates = candidates.filter(
        (candidate): candidate is {
          group: string
          widthDiffRatio: number
          titleDistance: number
        } => candidate.titleDistance !== null
      )
      if (titleRankedCandidates.length < 2) {
        continue
      }

      const bestByTitle = titleRankedCandidates[0]
      const secondByTitle = titleRankedCandidates[1]
      if (
        bestByTitle.titleDistance > MAX_TITLE_SIGNATURE_DISTANCE ||
        secondByTitle.titleDistance - bestByTitle.titleDistance <
          MIN_TITLE_DISTANCE_GAP
      ) {
        continue
      }

      if (!referencedGroups.has(bestByTitle.group)) continue

      const groupedUrls = nextReferenceGroupToUrls.get(bestByTitle.group) ?? []
      if (!groupedUrls.includes(orphanUrl)) groupedUrls.push(orphanUrl)

      const existing = nextImageMetaByUrl.get(orphanUrl)
      if (existing) {
        existing.captions.add(`${bestByTitle.group}（续）`)
      } else {
        nextImageMetaByUrl.set(orphanUrl, {
          captions: new Set([`${bestByTitle.group}（续）`]),
          headings: new Set(),
          texts: new Set(),
        })
      }

      const existingGroups =
        nextUrlToReferenceGroups.get(orphanUrl) ?? new Set<string>()
      existingGroups.add(bestByTitle.group)
      nextUrlToReferenceGroups.set(orphanUrl, existingGroups)
      nextReferenceGroupToUrls.set(bestByTitle.group, groupedUrls)
      continue
    }

    const bestCandidate = candidates[0]
    if (!referencedGroups.has(bestCandidate.group)) continue

    const groupedUrls = nextReferenceGroupToUrls.get(bestCandidate.group) ?? []
    if (!groupedUrls.includes(orphanUrl)) groupedUrls.push(orphanUrl)

    const existing = nextImageMetaByUrl.get(orphanUrl)
    if (existing) {
      existing.captions.add(`${bestCandidate.group}（续）`)
    } else {
      nextImageMetaByUrl.set(orphanUrl, {
        captions: new Set([`${bestCandidate.group}（续）`]),
        headings: new Set(),
        texts: new Set(),
      })
    }

    const existingGroups =
      nextUrlToReferenceGroups.get(orphanUrl) ?? new Set<string>()
    existingGroups.add(bestCandidate.group)
    nextUrlToReferenceGroups.set(orphanUrl, existingGroups)
    nextReferenceGroupToUrls.set(bestCandidate.group, groupedUrls)
  }

  return {
    imageMetaByUrl: new Map(
      Array.from(nextImageMetaByUrl.entries()).map(([url, entry]) => [
        url,
        cloneCatalogEntry(entry),
      ])
    ),
    urlToReferenceGroups: nextUrlToReferenceGroups,
    referenceGroupToUrls: nextReferenceGroupToUrls,
  }
}
