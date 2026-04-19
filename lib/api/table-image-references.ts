import {
  DOCUMENT_REFERENCE_PATTERN,
  getDocumentReferenceBase,
  normalizeDocumentReference,
} from "@/lib/document-references"

export interface ResolvedTableImage {
  url: string
  caption?: string
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function extractLatestReference(text: string): string | undefined {
  const regex = new RegExp(DOCUMENT_REFERENCE_PATTERN)
  let match: RegExpExecArray | null
  let latest: string | undefined
  while ((match = regex.exec(text)) !== null) {
    latest = normalizeDocumentReference(match[0])
  }
  return latest
}

function extractEntryReference(entry: ResolvedTableImage): string | undefined {
  if (!entry.caption) return undefined
  const regex = new RegExp(DOCUMENT_REFERENCE_PATTERN)
  const match = regex.exec(entry.caption)
  return match ? normalizeDocumentReference(match[0]) : undefined
}

export function injectResolvedTableImageReferences(
  markdown: string,
  tableImages: ResolvedTableImage[]
): string {
  if (tableImages.length === 0) return markdown

  const buildImageTag = (entry: ResolvedTableImage) => {
    const alt = entry.caption
      ? ` alt="${escapeHtmlAttribute(entry.caption)}"`
      : ""
    return `<img src="${entry.url}"${alt}>`
  }
  const entries = tableImages.map((entry) => ({
    ...entry,
    reference: extractEntryReference(entry),
    used: false,
  }))

  const takeMatchingEntry = (tableReference?: string) => {
    if (tableReference) {
      const exactMatch = entries.find(
        (entry) => !entry.used && entry.reference === tableReference
      )
      if (exactMatch) {
        exactMatch.used = true
        return exactMatch
      }

      const baseReference = getDocumentReferenceBase(tableReference)
      const baseMatch = entries.find(
        (entry) =>
          !entry.used &&
          entry.reference &&
          getDocumentReferenceBase(entry.reference) === baseReference
      )
      if (baseMatch) {
        baseMatch.used = true
        return baseMatch
      }
    }

    const sequentialMatch = entries.find((entry) => !entry.used)
    if (!sequentialMatch) return undefined
    sequentialMatch.used = true
    return sequentialMatch
  }

  const tableRegex = /<table\b[\s\S]*?<\/table>/gi
  let nextMarkdown = ""
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = tableRegex.exec(markdown)) !== null) {
    const prefix = markdown.slice(lastIndex, match.index)
    const tableReference = extractLatestReference(prefix)
    const matchedEntry = takeMatchingEntry(tableReference)

    nextMarkdown += prefix
    nextMarkdown += match[0]
    if (matchedEntry) {
      nextMarkdown += `\n${buildImageTag(matchedEntry)}`
    }

    lastIndex = match.index + match[0].length
  }

  nextMarkdown += markdown.slice(lastIndex)

  const leftoverImages = entries
    .filter((entry) => !entry.used)
    .map(buildImageTag)
    .join("\n")
  if (!leftoverImages) return nextMarkdown

  return `${nextMarkdown}\n${leftoverImages}`
}
