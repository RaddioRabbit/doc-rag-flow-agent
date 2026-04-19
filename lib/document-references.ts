export const DOCUMENT_REFERENCE_PATTERN =
  /[图表]\s*[A-Za-z0-9]+(?:\s*[\.．-]\s*[A-Za-z0-9]+)*(?:\s*[（(]\s*续\s*[)）])?/g

const CONTINUATION_SUFFIX_PATTERN = /\s*[（(]\s*续\s*[)）]$/u

export function normalizeDocumentReference(raw: string): string {
  return raw.replace(/\s+/g, "").replace(/．/g, ".")
}

export function getDocumentReferenceBase(raw: string): string {
  return normalizeDocumentReference(raw).replace(
    CONTINUATION_SUFFIX_PATTERN,
    ""
  )
}

export function extractDocumentReferences(text: string): string[] {
  const matches = text.matchAll(new RegExp(DOCUMENT_REFERENCE_PATTERN))
  const references = new Set<string>()

  for (const match of matches) {
    const value = match[0]?.trim()
    if (!value) continue
    references.add(normalizeDocumentReference(value))
  }

  return Array.from(references)
}

export function extractPrimaryDocumentReference(
  text: string
): string | undefined {
  return extractDocumentReferences(text)[0]
}

export function buildDocumentReferenceTokens(
  values: Iterable<string | null | undefined>
): Set<string> {
  const tokens = new Set<string>()

  for (const value of values) {
    if (!value) continue
    const trimmed = value.trim()
    if (!trimmed) continue

    tokens.add(trimmed)

    const normalized = normalizeDocumentReference(trimmed)
    tokens.add(normalized)

    for (const reference of extractDocumentReferences(trimmed)) {
      tokens.add(reference)
      tokens.add(getDocumentReferenceBase(reference))
    }
  }

  return tokens
}
