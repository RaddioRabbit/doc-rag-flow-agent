import { BaseDocumentLoader } from "@langchain/core/document_loaders/base"
import { Document } from "@langchain/core/documents"

import { embedTexts as defaultEmbedTexts } from "@/lib/api/embedding"
import {
  upsertVectors as defaultUpsertVectors,
  deleteVectorsByDocumentId as defaultDeleteVectorsByDocumentId,
} from "@/lib/api/pinecone"
import { extractPrimaryDocumentReference } from "@/lib/document-references"
import type { PineconeMetadata } from "@/lib/api/types"

import type { LoaderMetadata } from "@/lib/langchain/loaders"

const VISION_BUSY_PLACEHOLDER = "[图片内容因服务繁忙暂无法识别]"

export type DescribeImageFn = (url: string) => Promise<string | null>

export interface IngestPipelineDependencies {
  embedTexts?: typeof defaultEmbedTexts
  upsertVectors?: typeof defaultUpsertVectors
  deleteVectorsByDocumentId?: typeof defaultDeleteVectorsByDocumentId
}

export interface RunIngestPipelineInput {
  documentId: string
  /** Loader for the format. The dispatcher in `loaders/` builds the right one. */
  loader: BaseDocumentLoader
  /**
   * Raw markdown used for the term-summary chunk extraction.
   * For PDFs this should be the post-injection markdown (so numbered terms
   * inside table images that were re-attached are also indexed).
   */
  sourceMarkdown: string
  /**
   * Table image URLs discovered upstream from MinerU's content_list.json.
   * Skipped for non-PDF inputs.
   */
  tableImageUrls?: string[]
  /**
   * Caller-provided async fn that turns a table image URL into a description
   * (typically: `readImageAsBase64` + `describeTableImage`). Returning null
   * skips the vision chunk for that URL. Skipped if `tableImageUrls` is empty.
   */
  describeImage?: DescribeImageFn
}

export interface IngestPipelineResult {
  textChunks: number
  visionChunks: number
  termSummaryChunk: boolean
  totalUpserted: number
}

interface BuiltChunk {
  text: string
  metadata: PineconeMetadata
}

/**
 * Ingest pipeline: loader → vision augmentation → term-summary chunk →
 * embed → upsert. Mirrors the post-parse half of
 * `lib/api/parser.ts:saveMarkdownAndEmbed` (lines 613-756) but operates on
 * LangChain `Document`s and is fully injectable for tests.
 *
 * Pre-loader I/O (downloading the MinerU zip, copying images to the public
 * directory, calling `injectTableImageReferences`, writing `full.md`) stays
 * in the caller — `parseDocument` for the live path, or the eval harness
 * for offline runs.
 */
export async function runIngestPipeline(
  input: RunIngestPipelineInput,
  deps: IngestPipelineDependencies = {}
): Promise<IngestPipelineResult> {
  const embedTexts = deps.embedTexts ?? defaultEmbedTexts
  const upsertVectors = deps.upsertVectors ?? defaultUpsertVectors
  const deleteVectorsByDocumentId =
    deps.deleteVectorsByDocumentId ?? defaultDeleteVectorsByDocumentId

  const { documentId, loader, sourceMarkdown, tableImageUrls, describeImage } =
    input

  try {
    await deleteVectorsByDocumentId(documentId)
  } catch (err) {
    console.error(
      `[runIngestPipeline] failed to delete old vectors for ${documentId}:`,
      err
    )
  }

  const textDocs = (await loader.load()) as Document<LoaderMetadata>[]
  const textChunks: BuiltChunk[] = textDocs.map((doc) => ({
    text: doc.pageContent,
    metadata: {
      documentId,
      chunkIndex: doc.metadata.chunkIndex,
      text: doc.pageContent,
      headings: doc.metadata.headings,
      imageUrls: doc.metadata.imageUrls,
      imageCaptions: doc.metadata.imageCaptions,
      pageNumber: doc.metadata.pageNumber,
    },
  }))

  const visionChunks = await buildVisionChunks({
    documentId,
    textChunks,
    tableImageUrls,
    describeImage,
  })

  const termSummary = buildTermSummaryChunk({
    documentId,
    sourceMarkdown,
    fallbackHeadings: textChunks.at(-1)?.metadata.headings ?? [],
  })

  const allChunks: BuiltChunk[] = [...textChunks, ...visionChunks]
  if (termSummary) allChunks.push(termSummary)

  // Re-sequence chunkIndex now that vision + term summary are merged in,
  // matching the legacy `${documentId}_${idx}` id scheme.
  allChunks.forEach((chunk, idx) => {
    chunk.metadata = { ...chunk.metadata, chunkIndex: idx, text: chunk.text }
  })

  if (allChunks.length === 0) {
    return {
      textChunks: 0,
      visionChunks: 0,
      termSummaryChunk: false,
      totalUpserted: 0,
    }
  }

  const texts = allChunks.map((c) => c.text)
  const embeddings = await embedTexts(texts)
  const vectors = allChunks.map((chunk, idx) => ({
    id: `${documentId}_${idx}`,
    values: embeddings[idx],
    metadata: {
      documentId,
      chunkIndex: idx,
      text: chunk.text,
      headings: chunk.metadata.headings,
      imageUrls: chunk.metadata.imageUrls,
      imageCaptions: chunk.metadata.imageCaptions,
      pageNumber: chunk.metadata.pageNumber,
      isTableVisionChunk: chunk.metadata.isTableVisionChunk === true,
      isTermSummary: chunk.metadata.isTermSummary === true,
    } as PineconeMetadata,
  }))

  await upsertVectors(vectors)

  return {
    textChunks: textChunks.length,
    visionChunks: visionChunks.length,
    termSummaryChunk: !!termSummary,
    totalUpserted: vectors.length,
  }
}

interface BuildVisionInput {
  documentId: string
  textChunks: BuiltChunk[]
  tableImageUrls?: string[]
  describeImage?: DescribeImageFn
}

async function buildVisionChunks(
  input: BuildVisionInput
): Promise<BuiltChunk[]> {
  const { documentId, textChunks, tableImageUrls, describeImage } = input
  if (!tableImageUrls?.length || !describeImage) return []

  const lastTextChunk = textChunks.at(-1)
  const inheritedHeadings = lastTextChunk?.metadata.headings ?? []
  const contextPrefix =
    inheritedHeadings.length > 0
      ? `[章节上下文: ${inheritedHeadings.join(" > ")}] `
      : ""

  const out: BuiltChunk[] = []
  for (const url of tableImageUrls) {
    try {
      const description = await describeImage(url)
      if (!description || description === VISION_BUSY_PLACEHOLDER) continue

      const text = `${contextPrefix}${description}`
      const captionRef = extractPrimaryDocumentReference(text)
      out.push({
        text,
        metadata: {
          documentId,
          chunkIndex: -1, // re-sequenced by caller
          text,
          headings: inheritedHeadings,
          imageUrls: [url],
          imageCaptions: captionRef ? [captionRef] : undefined,
          isTableVisionChunk: true,
        },
      })
    } catch (err) {
      console.error(
        `[runIngestPipeline] vision error for ${url}:`,
        err instanceof Error ? err.message : err
      )
    }
  }
  return out
}

interface BuildTermSummaryInput {
  documentId: string
  sourceMarkdown: string
  fallbackHeadings: string[]
}

function buildTermSummaryChunk(
  input: BuildTermSummaryInput
): BuiltChunk | null {
  const { documentId, sourceMarkdown, fallbackHeadings } = input
  // Mirrors `extractTermSummaryChunk` in lib/api/parser.ts.
  const termRegex = /^(\d+(?:\.\d+)+)[\s。.](.+)$/gm
  const seen = new Set<string>()
  const terms: { code: string; name: string }[] = []

  let match: RegExpExecArray | null
  while ((match = termRegex.exec(sourceMarkdown)) !== null) {
    const code = match[1].trim()
    let name = match[2].trim()
    if (name.length > 80) name = name.slice(0, 80) + "..."
    const key = `${code} ${name}`
    if (!seen.has(key)) {
      seen.add(key)
      terms.push({ code, name })
    }
  }

  if (terms.length === 0) return null

  const text = [
    "[文档术语与定义汇总]",
    `本文档共包含 ${terms.length} 个编号条目/术语定义：`,
    ...terms.map((t) => `${t.code} ${t.name}`),
    "以上为本文档全部编号条目，回答相关问题时请完整列出，不得遗漏。",
  ].join("\n")

  return {
    text,
    metadata: {
      documentId,
      chunkIndex: -1,
      text,
      headings: fallbackHeadings,
      imageUrls: [],
      isTermSummary: true,
    },
  }
}
