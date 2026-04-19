import type { Chunk } from "./types"
import {
  DOCUMENT_REFERENCE_PATTERN,
  extractPrimaryDocumentReference,
  normalizeDocumentReference,
} from "../document-references"

const SECTION_SPLIT_THRESHOLD = 1500

export function chunkMarkdown(
  markdown: string,
  publicImageUrlMapper?: (relativePath: string) => string
): Chunk[] {
  const lines = markdown.split("\n")
  const chunks: Chunk[] = []
  let currentHeadings: string[] = []
  let bufferLines: string[] = []

  const flushChunk = (forceText?: string) => {
    const text = (forceText ?? bufferLines.join("\n")).trim()
    if (!text) {
      if (!forceText) bufferLines = []
      return
    }
    // Skip heading-only chunks to avoid empty context sections
    const textLines = text.split("\n").filter((l) => l.trim().length > 0)
    if (textLines.length === 1 && /^#{1,6}\s+/.test(textLines[0])) {
      if (!forceText) bufferLines = []
      return
    }
    const imageUrls: string[] = []
    const imageCaptions: string[] = []
    const seenUrls = new Set<string>()

    // Helper: extract figure caption from alt text only.
    // Accept "图X.Y[.Z]" / "表C.1（续）" or short alt (<=30 chars).
    function extractFigureCaptionFromAlt(alt: string): string | undefined {
      if (!alt) return undefined
      const match = extractPrimaryDocumentReference(alt)
      if (match) return match
      const trimmed = alt.trim()
      if (trimmed.length > 0 && trimmed.length <= 30) return trimmed
      return undefined
    }

    // Collect ALL "图N.N[.N]" / "表N.N[.N]" references with their positions in text.
    // This lets us pick the reference nearest to each image tag, which is how
    // humans would read the document (caption sits next to the figure).
    type FigureRef = { ref: string; index: number }
    const figureRefs: FigureRef[] = []
    const figureRefRegex = new RegExp(DOCUMENT_REFERENCE_PATTERN)
    let fm: RegExpExecArray | null
    while ((fm = figureRefRegex.exec(text)) !== null) {
      figureRefs.push({
        ref: normalizeDocumentReference(fm[0]),
        index: fm.index,
      })
    }

    // Also collect explicit captions like "图 1.1 系统架构" or "表2.3 性能对比"
    const captionMap = new Map<number, string>()
    const captionRegex = new RegExp(
      `(${DOCUMENT_REFERENCE_PATTERN.source})\\s*([\\u4e00-\\u9fa5A-Za-z0-9_\\-\\s]+)`,
      "g"
    )
    let cm: RegExpExecArray | null
    while ((cm = captionRegex.exec(text)) !== null) {
      captionMap.set(
        cm.index,
        normalizeDocumentReference(cm[1]) + " " + cm[2].trim()
      )
    }

    function nearestCaption(pos: number): string | undefined {
      if (captionMap.size === 0) return undefined
      let best: string | undefined
      let bestDist = Infinity
      for (const [idx, cap] of captionMap.entries()) {
        const dist = pos - idx
        const adjusted = dist >= 0 ? dist : -dist * 1.5
        if (adjusted < bestDist) {
          bestDist = adjusted
          best = cap
        }
      }
      return best?.trim()
    }

    // Find the figure ref closest to a given position, preferring refs that
    // appear BEFORE the image (figures are usually referenced first then shown).
    // If none precedes, fall back to the nearest ref after.
    function nearestFigureRef(pos: number): string | undefined {
      if (figureRefs.length === 0) return undefined
      let best: FigureRef | undefined
      let bestDist = Infinity
      for (const fr of figureRefs) {
        const dist = pos - fr.index // positive when ref is before the image
        const adjusted = dist >= 0 ? dist : -dist * 1.5 // mildly penalize refs after
        if (adjusted < bestDist) {
          bestDist = adjusted
          best = fr
        }
      }
      return best?.ref
    }

    function extractHtmlAttribute(tag: string, attribute: string): string {
      const escapedAttribute = attribute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const match = tag.match(
        new RegExp(`${escapedAttribute}\\s*=\\s*["']([^"']*)["']`, "i")
      )
      return match?.[1] ?? ""
    }

    // Markdown image syntax: ![alt](src)
    const mdImgRegex = /!\[([^\]]*)\]\(([^)]+)\)/g
    let m: RegExpExecArray | null
    while ((m = mdImgRegex.exec(text)) !== null) {
      const alt = m[1]
      const src = m[2]
      const pos = m.index
      const url = src.startsWith("http")
        ? src
        : publicImageUrlMapper
          ? publicImageUrlMapper(src)
          : src
      if (!seenUrls.has(url)) {
        seenUrls.add(url)
        imageUrls.push(url)
        const caption =
          extractFigureCaptionFromAlt(alt) ||
          nearestCaption(pos) ||
          nearestFigureRef(pos) ||
          ""
        imageCaptions.push(caption)
      }
    }
    // HTML img tags: <img src="...">
    // These are injected by the parser around tables and lack alt text, so the
    // only way to give them a real caption is by scanning surrounding text for
    // "图X.Y.Z" / "表X.Y.Z" patterns.
    const htmlImgRegex = /<img\b[^>]*>/gi
    while ((m = htmlImgRegex.exec(text)) !== null) {
      const tag = m[0]
      const src = extractHtmlAttribute(tag, "src")
      const alt = extractHtmlAttribute(tag, "alt")
      const pos = m.index
      if (!src) continue
      const url = src.startsWith("http")
        ? src
        : publicImageUrlMapper
          ? publicImageUrlMapper(src)
          : src
      if (!seenUrls.has(url)) {
        seenUrls.add(url)
        imageUrls.push(url)
        imageCaptions.push(
          extractFigureCaptionFromAlt(alt) ||
            nearestCaption(pos) ||
            nearestFigureRef(pos) ||
            ""
        )
      }
    }

    chunks.push({
      text,
      headings: [...currentHeadings],
      imageUrls,
      imageCaptions: imageCaptions.length > 0 ? imageCaptions : undefined,
    })
    if (!forceText) bufferLines = []
  }

  // Detect numbered list items like "2.0.1 ", "1. ", "(1) " etc.
  const isNumberedItem = (text: string) =>
    /^\d+(\.\d+)*[\s．.]/.test(text.trim())

  const splitSection = (sectionLines: string[]) => {
    const text = sectionLines.join("\n").trim()
    if (!text) return
    if (text.length <= SECTION_SPLIT_THRESHOLD) {
      flushChunk(text)
      return
    }
    // Split by blank-line paragraphs
    const paragraphs: string[] = []
    let currentPara: string[] = []
    for (const line of sectionLines) {
      if (line.trim() === "") {
        if (currentPara.length > 0) {
          paragraphs.push(currentPara.join("\n").trim())
          currentPara = []
        }
      } else {
        currentPara.push(line)
      }
    }
    if (currentPara.length > 0) {
      paragraphs.push(currentPara.join("\n").trim())
    }

    let accum: string[] = []
    let accumLen = 0
    for (const para of paragraphs) {
      const allNumbered =
        accum.length > 0 && accum.every((p) => isNumberedItem(p))
      const paraIsNumbered = isNumberedItem(para)
      const preserveList = allNumbered && paraIsNumbered
      const threshold = preserveList
        ? SECTION_SPLIT_THRESHOLD * 2
        : SECTION_SPLIT_THRESHOLD

      if (accumLen + para.length > threshold && accum.length > 0) {
        flushChunk(accum.join("\n\n"))
        accum = [para]
        accumLen = para.length
      } else {
        accum.push(para)
        accumLen += para.length + 2 // for \n\n
      }
    }
    if (accum.length > 0) {
      flushChunk(accum.join("\n\n"))
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const h1 = line.match(/^#\s+(.+)$/)
    const h2 = line.match(/^##\s+(.+)$/)
    const h3 = line.match(/^###\s+(.+)$/)

    if (h1 || h2 || h3) {
      if (bufferLines.length > 0) {
        splitSection(bufferLines)
      }
      const title = (h1?.[1] ?? h2?.[1] ?? h3?.[1] ?? "").trim()
      if (h1) {
        currentHeadings = [title]
      } else if (h2) {
        currentHeadings = [currentHeadings[0] || title, title]
      } else if (h3) {
        currentHeadings = [
          currentHeadings[0] || title,
          currentHeadings[1] || title,
          title,
        ]
      }
      bufferLines = [line]
    } else {
      bufferLines.push(line)
    }
  }

  if (bufferLines.length > 0) {
    splitSection(bufferLines)
  }

  return chunks
}
