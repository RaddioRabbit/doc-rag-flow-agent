import type { PineconeMetadata } from "@/lib/api/types"
import {
  extractDocumentReferences,
  getDocumentReferenceBase,
  normalizeDocumentReference,
} from "@/lib/document-references"

type ImageReferenceSource = Pick<
  PineconeMetadata,
  "imageUrls" | "imageCaptions" | "headings" | "text"
>

// Upper bound on per-chunk text we keep for reference extraction. The
// regex only needs to see "图/表N.N" style tokens, which almost always
// appear near the top of a chunk (caption line / section prefix). 500
// characters is long enough to cover continuation markers while keeping
// memory bounded when a document has hundreds of chunks.
const CHUNK_TEXT_SNIPPET_LIMIT = 500
const IMAGE_URL_PATTERN = /\.(png|jpe?g|gif|webp)(?:$|\?)/i

export function isUsableImageUrl(url: string): boolean {
  return IMAGE_URL_PATTERN.test(url)
}

export interface ImageReferenceCatalogEntry {
  captions: Set<string>
  headings: Set<string>
  texts: Set<string>
}

export interface ImageReferenceCatalog {
  imageMetaByUrl: Map<string, ImageReferenceCatalogEntry>
  urlToReferenceGroups: Map<string, Set<string>>
  referenceGroupToUrls: Map<string, string[]>
}

interface RankedReferenceGroupUrlsOptions {
  preferredUrls?: Iterable<string>
}

function entryMatchesReference(
  values: Iterable<string>,
  group: string
): boolean {
  for (const value of values) {
    for (const reference of extractDocumentReferences(value)) {
      if (getDocumentReferenceBase(reference) === group) return true
    }

    if (normalizeDocumentReference(value) === group) return true
  }

  return false
}

function getReferenceSignalPriority(
  entry: ImageReferenceCatalogEntry | undefined,
  group: string
): number {
  if (!entry) return 3
  if (entryMatchesReference(entry.captions, group)) return 0
  if (entryMatchesReference(entry.headings, group)) return 1
  if (entryMatchesReference(entry.texts, group)) return 2
  return 3
}

export function getRankedReferenceGroupUrls(
  catalog: ImageReferenceCatalog,
  rawGroup: string,
  options: RankedReferenceGroupUrlsOptions = {}
): string[] {
  const group = getDocumentReferenceBase(rawGroup)
  const urls = catalog.referenceGroupToUrls.get(group) ?? []
  if (urls.length <= 1) return [...urls]

  const preferredOrder = new Map<string, number>()
  let orderIndex = 0
  for (const url of options.preferredUrls ?? []) {
    if (preferredOrder.has(url)) continue
    preferredOrder.set(url, orderIndex)
    orderIndex += 1
  }

  return [...urls].sort((left, right) => {
    const leftPriority = getReferenceSignalPriority(
      catalog.imageMetaByUrl.get(left),
      group
    )
    const rightPriority = getReferenceSignalPriority(
      catalog.imageMetaByUrl.get(right),
      group
    )
    if (leftPriority !== rightPriority) return leftPriority - rightPriority

    const leftIndex = urls.indexOf(left)
    const rightIndex = urls.indexOf(right)
    if (leftIndex !== rightIndex) return leftIndex - rightIndex

    const leftPreferred = preferredOrder.get(left) ?? Number.POSITIVE_INFINITY
    const rightPreferred = preferredOrder.get(right) ?? Number.POSITIVE_INFINITY
    if (leftPreferred !== rightPreferred) return leftPreferred - rightPreferred

    return 0
  })
}

export function buildImageReferenceCatalog(
  records: ImageReferenceSource[]
): ImageReferenceCatalog {
  const imageMetaByUrl = new Map<string, ImageReferenceCatalogEntry>()
  const urlToReferenceGroups = new Map<string, Set<string>>()
  const referenceGroupToUrls = new Map<string, string[]>()

  for (const record of records) {
    const imageUrls = record.imageUrls || []
    const imageCaptions = record.imageCaptions || []
    const headings = record.headings || []
    const usableImageUrls = imageUrls.filter(isUsableImageUrl)
    const chunkText =
      typeof record.text === "string" && record.text.length > 0
        ? record.text.slice(0, CHUNK_TEXT_SNIPPET_LIMIT)
        : ""

    for (let index = 0; index < imageUrls.length; index++) {
      const url = imageUrls[index]
      if (!url || !isUsableImageUrl(url)) continue

      const entry = imageMetaByUrl.get(url) ?? {
        captions: new Set<string>(),
        headings: new Set<string>(),
        texts: new Set<string>(),
      }

      const caption = imageCaptions[index]
      if (caption) entry.captions.add(caption)
      for (const heading of headings) {
        if (heading) entry.headings.add(heading)
      }
      if (chunkText && !caption && usableImageUrls.length === 1) {
        entry.texts.add(chunkText)
      }
      imageMetaByUrl.set(url, entry)
    }
  }

  for (const [url, entry] of imageMetaByUrl.entries()) {
    const groups = new Set<string>()
    const explicitReferenceText = [
      ...entry.captions.values(),
      ...entry.headings.values(),
    ].join("\n")

    for (const reference of extractDocumentReferences(explicitReferenceText)) {
      groups.add(getDocumentReferenceBase(reference))
    }

    // Only fall back to chunk text when higher-signal sources failed.
    // This avoids one shared chunk mentioning multiple table numbers from
    // assigning every referenced group to every image in that chunk.
    if (groups.size === 0) {
      const fallbackReferenceText = [...entry.texts.values()].join("\n")
      for (const reference of extractDocumentReferences(fallbackReferenceText)) {
        groups.add(getDocumentReferenceBase(reference))
      }
    }

    urlToReferenceGroups.set(url, groups)

    for (const group of groups) {
      const urls = referenceGroupToUrls.get(group) ?? []
      if (!urls.includes(url)) {
        urls.push(url)
      }
      referenceGroupToUrls.set(group, urls)
    }
  }

  return {
    imageMetaByUrl,
    urlToReferenceGroups,
    referenceGroupToUrls,
  }
}
