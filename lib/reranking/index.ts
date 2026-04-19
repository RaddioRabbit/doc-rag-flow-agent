/**
 * Advanced Reranking Module
 * Provides query-time reranking and score fusion for improved recall
 * Implements LightRAG's vector-graph fusion concepts
 */

import type { PineconeMetadata } from "../api/types"
import { embedTexts } from "../api/embedding"
import { getGlobalGraphManager } from "../graph"
import { queryEntities, findRelatedEntities } from "../api/entities"
import { findRelevantRelationships } from "../api/relationships"
import { getDocumentPath, getPublicImageUrl } from "../api/documents"
import { chunkMarkdown } from "../api/chunker"
import { readFile } from "fs/promises"
import { downloadFile, getParsedFilePath } from "@/lib/supabase/storage"

export interface RerankingOptions {
  vectorWeight?: number
  graphWeight?: number
  entityWeight?: number
  relationshipWeight?: number
  positionWeight?: number
  keywordWeight?: number
  maxChunks?: number
  query: string
  documentId: string
  queryEmbedding?: number[]
  isEnumerationQuery?: boolean
  skipGraphAugmentation?: boolean
}

export interface RankedChunk {
  id: string
  score: number
  vectorScore: number
  graphScore: number
  entityScore: number
  relationshipScore: number
  positionScore: number
  keywordScore: number
  metadata: PineconeMetadata
}

type QuerySignals = {
  keywords: string[]
  references: string[]
}

const QUERY_STOP_WORDS = new Set([
  "什么",
  "哪些",
  "有什么",
  "要求",
  "标准",
  "内容",
  "关于",
  "这个",
  "那个",
  "以及",
  "相关",
  "一下",
  "一个",
  "一些",
  "如何",
  "是否",
  "可以",
  "需要",
  "说明",
  "具体",
  "详细",
  "全部",
  "所有",
  "列出",
])

function normalizeRef(input: string): string {
  return input.replace(/\s+/g, "").replace(/．/g, ".").toLowerCase()
}

function extractQuerySignals(query: string): QuerySignals {
  const referenceMatches = Array.from(
    query.matchAll(/[附录图表]\s*[A-Za-z0-9]+(?:[\.．-][A-Za-z0-9]+)*/g)
  ).map((match) => normalizeRef(match[0]))

  const normalizedQuery = query
    .replace(
      /有哪些|有什么|多少条|多少|一共|几个|列出|全部|所有|具体|详细|要求|标准|说明|请问|是否|如何|是什么|是啥|指什么|内容是什么|包括什么/g,
      " "
    )
    .replace(/[，。？！、,.!?]/g, " ")

  const rawKeywords =
    normalizedQuery.match(/[\u4e00-\u9fff]{2,16}|[A-Za-z][A-Za-z0-9.-]{1,}/g) ||
    []
  const keywords = Array.from(
    new Set(
      rawKeywords
        .map((keyword) => keyword.trim())
        .filter(
          (keyword) =>
            keyword.length >= 2 &&
            !QUERY_STOP_WORDS.has(keyword) &&
            !/^[A-Za-z]$/.test(keyword)
        )
    )
  )

  return {
    keywords,
    references: Array.from(new Set(referenceMatches)),
  }
}

function computeKeywordScore(
  metadata: PineconeMetadata,
  signals: QuerySignals
): number {
  const headingText = (metadata.headings || []).join(" ")
  const captionText = (metadata.imageCaptions || []).join(" ")
  const text = metadata.text || ""
  const normalizedCombined = normalizeRef(`${headingText}\n${captionText}\n${text}`)
  const lowerHeading = headingText.toLowerCase()
  const lowerCaption = captionText.toLowerCase()
  const lowerText = text.toLowerCase()

  let score = 0

  for (const reference of signals.references) {
    if (normalizedCombined.includes(reference)) {
      score += 1.4
    }
  }

  for (const keyword of signals.keywords) {
    const lowerKeyword = keyword.toLowerCase()
    if (lowerHeading.includes(lowerKeyword)) {
      score += 0.8
      continue
    }
    if (lowerCaption.includes(lowerKeyword)) {
      score += 0.6
      continue
    }
    if (lowerText.includes(lowerKeyword)) {
      score += 0.35
    }
  }

  return Math.min(score, 3)
}

export function computeLexicalMatchScore(
  query: string,
  metadata: PineconeMetadata
): number {
  return computeKeywordScore(metadata, extractQuerySignals(query))
}

async function loadDocumentMarkdown(documentId: string): Promise<string | null> {
  try {
    const buffer = await downloadFile(getParsedFilePath(documentId, "full.md"))
    return buffer.toString("utf-8")
  } catch {
    try {
      return await readFile(`${getDocumentPath(documentId)}/full.md`, "utf-8")
    } catch {
      return null
    }
  }
}

/**
 * Rerank chunks using hybrid scoring (vector + graph + entity + relationship)
 * Simulates LightRAG's vector-graph fusion
 */
export async function rerankChunks(
  initialChunks: { id: string; score: number; metadata?: PineconeMetadata }[],
  options: RerankingOptions
): Promise<RankedChunk[]> {
  const {
    vectorWeight = 1.0,
    graphWeight = 0.8,
    entityWeight = 0.7,
    relationshipWeight = 0.6,
    positionWeight = 0.3,
    keywordWeight = 1.2,
    maxChunks = 15,
  } = options

  // Reuse query embedding if provided to avoid redundant API calls
  const queryEmbedding = options.queryEmbedding ?? (await embedTexts([options.query]))[0]
  const signals = extractQuerySignals(options.query)

  let relatedEntities: Awaited<ReturnType<typeof findRelatedEntities>> = []
  let traversedNodes: Awaited<ReturnType<ReturnType<typeof getGlobalGraphManager>["findRelatedEntities"]>> = []

  if (!options.skipGraphAugmentation) {
    const graphManager = getGlobalGraphManager()

    // Parallelize independent queries
    ;[relatedEntities, , traversedNodes] = await Promise.all([
      findRelatedEntities(queryEmbedding, 0.45, 20, {
        documentId: options.documentId,
      }),
      findRelevantRelationships(queryEmbedding, 0.35, 10),
      graphManager.findRelatedEntities(queryEmbedding, 0.6, 10),
    ])
  }

  // Score enhancement
  const enhancedChunks: RankedChunk[] = []

  for (const chunk of initialChunks) {
    if (!chunk.metadata) continue

    let graphScore = 0
    let entityScore = 0
    let relationshipScore = 0
    let positionScore = 0
    const keywordScore = computeKeywordScore(chunk.metadata, signals)

    // Check if chunk belongs to a section that matches related entities
    const sectionName = chunk.metadata.headings?.[chunk.metadata.headings.length - 1]
    if (sectionName) {
      for (const entity of relatedEntities) {
        if (
          entity.name.toLowerCase().includes(sectionName.toLowerCase()) ||
          sectionName.toLowerCase().includes(entity.name.toLowerCase())
        ) {
          entityScore = 0.8
          break
        }
      }
    }

    // Check if chunk text contains entity names
    if (chunk.metadata.text) {
      for (const entity of relatedEntities) {
        if (chunk.metadata.text.toLowerCase().includes(entity.name.toLowerCase())) {
          entityScore += 0.3
        }
      }
    }

    // Check if chunk is a table/table-vision (already handled in original code)
    if (chunk.metadata.isTableVisionChunk) {
      relationshipScore += 0.5
    }

    // Position bonus (earlier chunks get slight boost)
    // For enumeration queries, disable position penalty to avoid suppressing tail content
    if (chunk.metadata.chunkIndex !== undefined) {
      if (options.isEnumerationQuery) {
        positionScore = 0
      } else {
        positionScore = Math.max(0, 1 - chunk.metadata.chunkIndex * 0.01)
      }
    }

    // Graph traversal bonus (computed once outside the loop)
    for (const { node } of traversedNodes) {
      if (chunk.metadata.text?.toLowerCase().includes(node.id.toLowerCase()) || sectionName?.toLowerCase().includes(node.id.toLowerCase())) {
        graphScore += 0.4
      }
    }

    // Final combined score
    const finalScore =
      (chunk.score * vectorWeight +
        graphScore * graphWeight +
        entityScore * entityWeight +
        relationshipScore * relationshipWeight +
        positionScore * positionWeight +
        keywordScore * keywordWeight) /
      (vectorWeight +
        graphWeight +
        entityWeight +
        relationshipWeight +
        positionWeight +
        keywordWeight)

    enhancedChunks.push({
      id: chunk.id,
      score: finalScore,
      vectorScore: chunk.score,
      graphScore,
      entityScore,
      relationshipScore,
      positionScore,
      keywordScore,
      metadata: chunk.metadata as PineconeMetadata,
    })
  }

  // Sort by final score and deduplicate
  const uniqueChunks = new Map<string, RankedChunk>()
  for (const chunk of enhancedChunks) {
    if (!uniqueChunks.has(chunk.id) || uniqueChunks.get(chunk.id)!.score < chunk.score) {
      uniqueChunks.set(chunk.id, chunk)
    }
  }

  return Array.from(uniqueChunks.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxChunks)
}

/**
 * Deduplicate chunks based on exact text content to avoid losing
 * semantically similar but distinct chunks (e.g., sibling definitions
 * under the same section heading).
 */
export function deduplicateChunks(chunks: RankedChunk[]): RankedChunk[] {
  const seen = new Set<string | number>()
  const result: RankedChunk[] = []

  for (const chunk of chunks) {
    if (!chunk.metadata || !chunk.metadata.text) {
      result.push(chunk)
      continue
    }

    const text = chunk.metadata.text.trim()
    const key = hashString(text)
    if (!seen.has(key)) {
      seen.add(key)
      result.push(chunk)
    }
  }

  return result
}

/**
 * Hash string for deduplication
 */
function hashString(str: string): string {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash // Convert to 32-bit integer
  }
  return hash.toString()
}

export interface EnhanceContextOptions {
  query: string
  maxContextTokens?: number
  maxChunks?: number
  documentId?: string
  queryEmbedding?: number[]
  relatedEntities?: unknown[]
  expandNeighbors?: boolean
  skipRelatedEntities?: boolean
}

function selectContextChunks(
  chunks: RankedChunk[],
  maxChunks: number,
  expandNeighbors: boolean
): RankedChunk[] {
  if (chunks.length <= maxChunks) {
    return chunks
      .slice()
      .sort((a, b) => (a.metadata.chunkIndex ?? 0) - (b.metadata.chunkIndex ?? 0))
  }

  const bestChunkByIndex = new Map<number, RankedChunk>()
  for (const chunk of chunks) {
    const chunkIndex = chunk.metadata.chunkIndex ?? 0
    const current = bestChunkByIndex.get(chunkIndex)
    if (!current || current.score < chunk.score) {
      bestChunkByIndex.set(chunkIndex, chunk)
    }
  }

  const rankedSeeds = Array.from(bestChunkByIndex.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return (a.metadata.chunkIndex ?? 0) - (b.metadata.chunkIndex ?? 0)
  })

  const selected: RankedChunk[] = []
  const selectedIds = new Set<string>()
  const neighborOffsets = expandNeighbors ? [-1, 1, -2, 2] : []

  const tryAddChunk = (chunk?: RankedChunk) => {
    if (!chunk || selected.length >= maxChunks || selectedIds.has(chunk.id)) {
      return
    }
    selected.push(chunk)
    selectedIds.add(chunk.id)
  }

  for (const seed of rankedSeeds) {
    if (selected.length >= maxChunks) break

    tryAddChunk(seed)

    const chunkIndex = seed.metadata.chunkIndex ?? 0
    for (const offset of neighborOffsets) {
      if (selected.length >= maxChunks) break
      tryAddChunk(bestChunkByIndex.get(chunkIndex + offset))
    }
  }

  return selected.sort(
    (a, b) => (a.metadata.chunkIndex ?? 0) - (b.metadata.chunkIndex ?? 0)
  )
}

/**
 * Enhance context for improved answers
 * Adds query-time context augmentation
 */
export async function enhanceContextWithGraph(
  chunks: RankedChunk[],
  options: EnhanceContextOptions
): Promise<{
  enhancedChunks: RankedChunk[]
  contextText: string
  relatedEntities: unknown[]
}> {
  const {
    query,
    maxContextTokens = 4000,
    maxChunks = 30,
    documentId,
    queryEmbedding: providedEmbedding,
    relatedEntities: providedEntities,
  } = options

  // Reuse embeddings/entities when provided to avoid redundant API calls
  let queryEmbedding = providedEmbedding

  let relatedEntitiesNodes: unknown[] = providedEntities ?? []
  if (!providedEntities && !options.skipRelatedEntities) {
    queryEmbedding = queryEmbedding ?? (await embedTexts([query]))[0]
    const relatedEntities = await queryEntities(
      queryEmbedding,
      5,
      documentId ? { documentId } : undefined
    )
    relatedEntitiesNodes = relatedEntities.nodes
  }

  // Select by relevance first, then restore document order for the final prompt.
  // The previous "sort by chunkIndex then slice" logic systematically favored
  // early appendix/table sections and could cut off the actual high-signal tail.
  const sortedChunks = selectContextChunks(
    chunks,
    maxChunks,
    Boolean(options.expandNeighbors)
  )

  // Rough token estimation: ~0.75 tokens per CJK character, ~0.25 per ASCII.
  // We use a conservative hybrid heuristic.
  function estimateTokens(text: string): number {
    const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]/g) || []).length
    const ascii = text.length - cjk
    return Math.ceil(cjk * 0.75 + ascii * 0.25)
  }

  let tokenCount = 0
  const contextChunks: RankedChunk[] = []

  for (const chunk of sortedChunks) {
    const text = chunk.metadata.text || ""
    const tokens = estimateTokens(text)
    if (tokenCount + tokens > maxContextTokens && contextChunks.length > 0) {
      break
    }
    tokenCount += tokens
    contextChunks.push(chunk)
  }

  // Build context text
  const contextText = contextChunks
    .map((c, i) => `[段落 ${i + 1}]\n${c.metadata.text || ""}`)
    .join("\n\n")

  return {
    enhancedChunks: contextChunks,
    contextText,
    relatedEntities: relatedEntitiesNodes,
  }
}

/**
 * For list queries, detect gaps in chunk indices and fill missing chunks
 * from the full document markdown. This recovers chunks that fell outside
 * the vector search top-k but are needed for continuity.
 */
export async function fillGapsForListQuery(
  chunks: RankedChunk[],
  documentId: string,
  maxGapSize: number = 3
): Promise<RankedChunk[]> {
  if (chunks.length === 0) return chunks

  const fullMarkdown = await loadDocumentMarkdown(documentId)
  if (!fullMarkdown) {
    return chunks
  }

  const allChunks = chunkMarkdown(fullMarkdown, (relPath) => {
    if (relPath.startsWith("http")) return relPath
    const normalizedPath = relPath.replace(/^\/+/, "").replace(/^images\//, "")
    return getPublicImageUrl(documentId, normalizedPath)
  })
  const allChunksByIndex = new Map<number, { id: string; text: string; metadata: PineconeMetadata }>()
  for (let idx = 0; idx < allChunks.length; idx++) {
    const c = allChunks[idx]
    const metadata: PineconeMetadata = {
      documentId,
      chunkIndex: idx,
      text: c.text,
      headings: c.headings,
      imageUrls: c.imageUrls,
      imageCaptions: c.imageCaptions,
      pageNumber: c.pageNumber,
    }
    allChunksByIndex.set(idx, {
      id: `${documentId}_${idx}`,
      text: c.text,
      metadata,
    })
  }

  const result = chunks.slice()
  const seenIds = new Set(result.map((c) => c.id))
  const seenTexts = new Set(result.map((c) => c.metadata.text?.trim()).filter(Boolean))

  const sorted = result
    .slice()
    .sort((a, b) => (a.metadata.chunkIndex ?? 0) - (b.metadata.chunkIndex ?? 0))

  for (let i = 1; i < sorted.length; i++) {
    const prevIndex = sorted[i - 1].metadata.chunkIndex ?? 0
    const currIndex = sorted[i].metadata.chunkIndex ?? 0
    const gap = currIndex - prevIndex
    if (gap > 1 && gap - 1 <= maxGapSize) {
      for (let idx = prevIndex + 1; idx < currIndex; idx++) {
        const source = allChunksByIndex.get(idx)
        if (!source) continue
        if (seenIds.has(source.id)) continue
        const trimmed = source.text.trim()
        if (seenTexts.has(trimmed)) continue

        seenIds.add(source.id)
        seenTexts.add(trimmed)
        result.push({
          id: source.id,
          score: 0.1,
          vectorScore: 0.1,
          graphScore: 0,
          entityScore: 0,
          relationshipScore: 0,
          positionScore: 0,
          keywordScore: 0,
          metadata: source.metadata,
        })
      }
    }
  }

  return result
}
