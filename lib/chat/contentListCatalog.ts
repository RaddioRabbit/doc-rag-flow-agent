import { extractDocumentReferences, getDocumentReferenceBase } from "@/lib/document-references"
import type {
  ImageReferenceCatalog,
  ImageReferenceCatalogEntry,
} from "@/lib/chat/imageReferences"

export interface TableImageEntry {
  path: string
  caption?: string
}

type ListFilesFn = (prefix: string) => Promise<Array<{ name: string }>>
type DownloadFileFn = (path: string) => Promise<Buffer>
type GetParsedFilePathFn = (documentId: string, fileName: string) => string
type GetPublicImageUrlFn = (documentId: string, imagePath: string) => string
type ExtractTableImageEntriesFn = (data: unknown) => TableImageEntry[]

export interface SupplementCatalogDeps {
  listFiles: ListFilesFn
  downloadFile: DownloadFileFn
  getParsedFilePath: GetParsedFilePathFn
  getPublicImageUrl: GetPublicImageUrlFn
  extractTableImageEntries: ExtractTableImageEntriesFn
}

const CONTENT_LIST_PATTERN = /content_list.*\.json$/i
const MAX_DISCOVERY_DEPTH = 4

function normalizePrefix(prefix: string): string {
  return prefix.endsWith("/") ? prefix : `${prefix}/`
}

function isLikelyDirectoryEntry(name: string): boolean {
  return !/\.[a-z0-9]+$/i.test(name)
}

function moveUrlToFront(urls: string[], url: string): string[] {
  const next = urls.filter((value) => value !== url)
  next.unshift(url)
  return next
}

export async function buildContentListCandidatePaths(
  listFiles: ListFilesFn,
  documentId: string
): Promise<string[]> {
  const rootPrefix = `${documentId}/parsed/`
  const discovered = new Set<string>()
  const visited = new Set<string>()

  async function walk(prefix: string, depth: number) {
    const normalizedPrefix = normalizePrefix(prefix)
    if (visited.has(normalizedPrefix) || depth > MAX_DISCOVERY_DEPTH) return
    visited.add(normalizedPrefix)

    let listed: Array<{ name: string }> = []
    try {
      listed = await listFiles(normalizedPrefix)
    } catch {
      return
    }

    for (const entry of listed) {
      const name = entry.name.trim()
      if (!name) continue

      if (CONTENT_LIST_PATTERN.test(name)) {
        discovered.add(`${normalizedPrefix}${name}`)
        continue
      }

      if (depth < MAX_DISCOVERY_DEPTH && isLikelyDirectoryEntry(name)) {
        await walk(`${normalizedPrefix}${name}`, depth + 1)
      }
    }
  }

  await walk(rootPrefix, 0)
  return Array.from(discovered)
}

export function mergeCatalogWithTableImageEntries(
  documentId: string,
  catalog: ImageReferenceCatalog,
  entries: TableImageEntry[],
  getPublicImageUrl: GetPublicImageUrlFn
): ImageReferenceCatalog {
  if (entries.length === 0) return catalog

  const supplementalMetaByUrl = new Map<string, ImageReferenceCatalogEntry>()
  const authoritativeGroupsByUrl = new Map<string, Set<string>>()
  const authoritativeUrlsByGroup = new Map<string, string[]>()
  for (const entry of entries) {
    const url = getPublicImageUrl(documentId, entry.path)
    const catalogEntry = supplementalMetaByUrl.get(url) ?? {
      captions: new Set<string>(),
      headings: new Set<string>(),
      texts: new Set<string>(),
    }
    if (entry.caption) catalogEntry.captions.add(entry.caption)
    supplementalMetaByUrl.set(url, catalogEntry)

    if (entry.caption) {
      for (const reference of extractDocumentReferences(entry.caption)) {
        const group = getDocumentReferenceBase(reference)
        const groups = authoritativeGroupsByUrl.get(url) ?? new Set<string>()
        groups.add(group)
        authoritativeGroupsByUrl.set(url, groups)

        const urls = authoritativeUrlsByGroup.get(group) ?? []
        if (!urls.includes(url)) urls.push(url)
        authoritativeUrlsByGroup.set(group, urls)
      }
    }
  }

  const mergedMetaByUrl = new Map(catalog.imageMetaByUrl)
  for (const [url, entry] of supplementalMetaByUrl) {
    const existing = mergedMetaByUrl.get(url)
    if (!existing) {
      mergedMetaByUrl.set(url, entry)
      continue
    }
    for (const cap of entry.captions) existing.captions.add(cap)
    for (const h of entry.headings) existing.headings.add(h)
    for (const t of entry.texts) existing.texts.add(t)
  }

  const urlToReferenceGroups = new Map<string, Set<string>>()
  const referenceGroupToUrls = new Map<string, string[]>()
  for (const [url, entry] of mergedMetaByUrl) {
    const groups = new Set<string>()
    const referenceText = [
      ...entry.captions.values(),
      ...entry.headings.values(),
      ...entry.texts.values(),
    ].join("\n")

    for (const reference of extractDocumentReferences(referenceText)) {
      groups.add(getDocumentReferenceBase(reference))
    }

    urlToReferenceGroups.set(url, groups)
    for (const group of groups) {
      const urls = referenceGroupToUrls.get(group) ?? []
      if (!urls.includes(url)) urls.push(url)
      referenceGroupToUrls.set(group, urls)
    }
  }

  if (authoritativeGroupsByUrl.size > 0) {
    for (const [url, authoritativeGroups] of authoritativeGroupsByUrl) {
      urlToReferenceGroups.set(url, new Set(authoritativeGroups))
    }

    for (const [group, urls] of referenceGroupToUrls) {
      const next = urls.filter((url) => {
        const authoritativeGroups = authoritativeGroupsByUrl.get(url)
        if (!authoritativeGroups) return true
        return authoritativeGroups.has(group)
      })
      if (next.length > 0) {
        referenceGroupToUrls.set(group, next)
      } else {
        referenceGroupToUrls.delete(group)
      }
    }

    for (const [group, authoritativeUrls] of authoritativeUrlsByGroup) {
      referenceGroupToUrls.set(group, [...authoritativeUrls])
    }
  } else {
    for (const entry of [...entries].reverse()) {
      if (!entry.caption) continue
      const url = getPublicImageUrl(documentId, entry.path)
      for (const reference of extractDocumentReferences(entry.caption)) {
        const group = getDocumentReferenceBase(reference)
        const urls = referenceGroupToUrls.get(group)
        if (!urls || !urls.includes(url)) continue
        referenceGroupToUrls.set(group, moveUrlToFront(urls, url))
      }
    }
  }

  return {
    imageMetaByUrl: mergedMetaByUrl,
    urlToReferenceGroups,
    referenceGroupToUrls,
  }
}

export async function supplementCatalogFromContentList(
  documentId: string,
  catalog: ImageReferenceCatalog,
  deps: SupplementCatalogDeps
): Promise<ImageReferenceCatalog> {
  try {
    const candidatePaths = [
      ...(await buildContentListCandidatePaths(deps.listFiles, documentId)),
      deps.getParsedFilePath(documentId, "content_list.json"),
      deps.getParsedFilePath(documentId, "content_list_v2.json"),
    ]
    const uniqueCandidatePaths = Array.from(new Set(candidatePaths))

    const tableEntries: TableImageEntry[] = []
    for (const candidatePath of uniqueCandidatePaths) {
      try {
        const buffer = await deps.downloadFile(candidatePath)
        const data = JSON.parse(buffer.toString("utf-8"))
        const entries = deps.extractTableImageEntries(data)

        console.log(
          "[chat][TRACE] supplementCatalogFromContentList loaded",
          candidatePath,
          "entries:",
          entries.length
        )

        tableEntries.push(...entries)
      } catch (err) {
        const message =
          typeof err === "object" && err !== null && "message" in err
            ? String((err as { message?: unknown }).message)
            : ""
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? String((err as { statusCode?: unknown }).statusCode)
            : ""

        if (statusCode === "404" || /Object not found/i.test(message)) {
          continue
        }

        console.error(
          "[chat] failed to load content_list candidate:",
          candidatePath,
          err
        )
      }
    }

    if (tableEntries.length === 0) return catalog

    return mergeCatalogWithTableImageEntries(
      documentId,
      catalog,
      tableEntries,
      deps.getPublicImageUrl
    )
  } catch (err) {
    console.error(
      "[chat] failed to supplement catalog from content_list:",
      err
    )
    return catalog
  }
}
