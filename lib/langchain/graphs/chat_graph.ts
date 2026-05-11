import { Annotation, StateGraph, START, END } from "@langchain/langgraph"

import { embedTexts as defaultEmbedTexts } from "@/lib/api/embedding"
import {
  queryVectors as defaultQueryVectors,
  fetchVectorsByIds as defaultFetchVectorsByIds,
} from "@/lib/api/pinecone"
import {
  rerankChunks as defaultRerankChunks,
  deduplicateChunks as defaultDeduplicateChunks,
  fillGapsForListQuery as defaultFillGapsForListQuery,
  enhanceContextWithGraph as defaultEnhanceContextWithGraph,
  type RankedChunk,
} from "@/lib/reranking"
import {
  buildImageReferenceCatalog,
  type ImageReferenceCatalog,
} from "@/lib/chat/imageReferences"
import type { PineconeMetadata } from "@/lib/api/types"

export type QueryIntent = "normal" | "enumeration"

export interface MatchInfo {
  id: string
  score: number
  metadata: PineconeMetadata
}

export interface ImageInfoEntry {
  score: number
  captions: Set<string>
  headings: Set<string>
  isOriginalMatch: boolean
}

export interface ImageCandidate {
  url: string
  info: ImageInfoEntry
  label: string
}

interface IntentSettings {
  topK: number
  neighborWindow: number
  maxNeighborChunks: number
  maxContextChunks: number
  maxRerankChunks: number
  maxContextTokens: number
}

const INTENT_SETTINGS: Record<QueryIntent, IntentSettings> = {
  // Mirrors app/api/chat/route.ts:240-339 — verified equivalent by
  // scripts/smoke-langchain-retriever.ts (100% top-15 chunkIndex overlap).
  normal: {
    topK: 30,
    neighborWindow: 2,
    maxNeighborChunks: 20,
    maxContextChunks: 50,
    maxRerankChunks: 30,
    maxContextTokens: 6000,
  },
  enumeration: {
    topK: 80,
    neighborWindow: 3,
    maxNeighborChunks: 60,
    maxContextChunks: 140,
    maxRerankChunks: 60,
    maxContextTokens: 9000,
  },
}

export const ChatGraphState = Annotation.Root({
  documentId: Annotation<string>,
  question: Annotation<string>,
  intent: Annotation<QueryIntent>,

  matches: Annotation<MatchInfo[]>,
  rankedChunks: Annotation<RankedChunk[]>,
  finalChunks: Annotation<RankedChunk[]>,

  contextText: Annotation<string>,
  imagesText: Annotation<string>,
  imageCandidates: Annotation<ImageCandidate[]>,
  imageInfoMap: Annotation<Map<string, ImageInfoEntry>>,
  candidateImageSet: Annotation<Set<string>>,
  candidateLabelMap: Annotation<Map<string, string>>,
  localImageCatalog: Annotation<ImageReferenceCatalog>,
})

export type ChatGraphStateType = typeof ChatGraphState.State
export type ChatGraphUpdate = typeof ChatGraphState.Update

export interface ChatGraphDependencies {
  embedTexts?: typeof defaultEmbedTexts
  queryVectors?: typeof defaultQueryVectors
  fetchVectorsByIds?: typeof defaultFetchVectorsByIds
  rerankChunks?: typeof defaultRerankChunks
  deduplicateChunks?: typeof defaultDeduplicateChunks
  fillGapsForListQuery?: typeof defaultFillGapsForListQuery
  enhanceContextWithGraph?: typeof defaultEnhanceContextWithGraph
}

/**
 * LangGraph state machine for the chat retrieval+context-assembly pipeline.
 *
 * Stops at "context ready" — the route still owns the OpenAI streaming, the
 * post-stream image reference resolver, and Supabase persistence. The graph's
 * value is structured tracing (LangSmith spans per node) and a clean seam
 * for shadow-mode A/B in app/api/chat/route.ts.
 *
 * Mirrors the legacy retrieval at app/api/chat/route.ts:229-402; verified by
 * scripts/smoke-langchain-retriever.ts (top-15 chunkIndex overlap on real data).
 */
export function buildChatGraph(deps: ChatGraphDependencies = {}) {
  const embedTexts = deps.embedTexts ?? defaultEmbedTexts
  const queryVectors = deps.queryVectors ?? defaultQueryVectors
  const fetchVectorsByIds = deps.fetchVectorsByIds ?? defaultFetchVectorsByIds
  const rerankChunks = deps.rerankChunks ?? defaultRerankChunks
  const deduplicateChunks = deps.deduplicateChunks ?? defaultDeduplicateChunks
  const fillGapsForListQuery = deps.fillGapsForListQuery ?? defaultFillGapsForListQuery
  const enhanceContextWithGraph = deps.enhanceContextWithGraph ?? defaultEnhanceContextWithGraph

  async function retrieveNode(state: ChatGraphStateType): Promise<ChatGraphUpdate> {
    const settings = INTENT_SETTINGS[state.intent]
    const isEnumeration = state.intent === "enumeration"

    const [questionEmbedding] = await embedTexts([state.question])
    const { matches } = await queryVectors(questionEmbedding, settings.topK, {
      documentId: state.documentId,
    })

    const matchInfos: MatchInfo[] = matches
      .filter((m): m is typeof m & { metadata: PineconeMetadata } => !!m.metadata)
      .map((m) => ({
        id: m.id,
        score: m.score ?? 0,
        metadata: m.metadata,
      }))

    if (matchInfos.length === 0) {
      return { matches: [], rankedChunks: [] }
    }

    const relatedIndices = new Set<number>()
    const matchIds = new Set<string>()
    for (const match of matchInfos) {
      matchIds.add(match.id)
      relatedIndices.add(match.metadata.chunkIndex)
      for (let offset = 1; offset <= settings.neighborWindow; offset++) {
        if (match.metadata.chunkIndex - offset >= 0) {
          relatedIndices.add(match.metadata.chunkIndex - offset)
        }
        relatedIndices.add(match.metadata.chunkIndex + offset)
      }
    }

    const extraIds = Array.from(relatedIndices)
      .map((idx) => `${state.documentId}_${idx}`)
      .filter((id) => !matchIds.has(id))

    let extraMetadata: PineconeMetadata[] = []
    if (extraIds.length > 0) {
      try {
        extraMetadata = await fetchVectorsByIds(extraIds)
      } catch (err) {
        console.error("[chat_graph] failed to fetch neighbor chunks:", err)
      }
    }

    const prioritizedMatches = [
      ...matchInfos.map((m) => ({ ...m, isOriginalMatch: true })),
      ...extraMetadata.map((m) => ({
        id: `${m.documentId}_${m.chunkIndex}`,
        metadata: m,
        score: 0,
        isOriginalMatch: false,
      })),
    ]

    const seenIds = new Set<string>()
    const initialChunks: { id: string; score: number; metadata: PineconeMetadata }[] = []
    let neighborCount = 0
    for (const match of prioritizedMatches) {
      if (!match.metadata) continue
      if (seenIds.has(match.id)) continue
      if (!match.isOriginalMatch) {
        if (neighborCount >= settings.maxNeighborChunks) continue
        neighborCount += 1
      }
      seenIds.add(match.id)
      initialChunks.push({
        id: match.id,
        score: match.score ?? 0,
        metadata: match.metadata,
      })
      if (initialChunks.length >= settings.maxContextChunks) break
    }

    const rerankedChunks = await rerankChunks(initialChunks, {
      query: state.question,
      documentId: state.documentId,
      queryEmbedding: questionEmbedding,
      maxChunks: settings.maxRerankChunks,
      isEnumerationQuery: isEnumeration,
      skipGraphAugmentation: isEnumeration,
    })

    return { matches: matchInfos, rankedChunks: rerankedChunks }
  }

  async function fillGapsNode(state: ChatGraphStateType): Promise<ChatGraphUpdate> {
    if (state.rankedChunks.length === 0) {
      return { finalChunks: [] }
    }
    if (state.intent !== "enumeration") {
      return { finalChunks: state.rankedChunks }
    }
    const filled = await fillGapsForListQuery(state.rankedChunks, state.documentId, 15)
    return { finalChunks: deduplicateChunks(filled) }
  }

  async function assembleContextNode(state: ChatGraphStateType): Promise<ChatGraphUpdate> {
    if (state.finalChunks.length === 0) {
      return {
        contextText: "",
        imagesText: "",
        imageCandidates: [],
        imageInfoMap: new Map(),
        candidateImageSet: new Set(),
        candidateLabelMap: new Map(),
        localImageCatalog: buildImageReferenceCatalog([]),
      }
    }

    const settings = INTENT_SETTINGS[state.intent]
    const isEnumeration = state.intent === "enumeration"

    const { contextText } = await enhanceContextWithGraph(state.finalChunks, {
      query: state.question,
      documentId: state.documentId,
      expandNeighbors: isEnumeration,
      maxChunks: settings.maxRerankChunks,
      maxContextTokens: settings.maxContextTokens,
      skipRelatedEntities: isEnumeration,
    })

    const originalMatchIds = new Set(state.matches.map((m) => m.id))
    const imageInfoMap = new Map<string, ImageInfoEntry>()
    for (const chunk of state.finalChunks) {
      const urls = chunk.metadata?.imageUrls
      if (!urls) continue
      const captions = chunk.metadata.imageCaptions || []
      const headings = chunk.metadata.headings || []
      const chunkIsOriginal = originalMatchIds.has(chunk.id)
      for (let i = 0; i < urls.length; i++) {
        const url = urls[i]
        if (!url) continue
        const entry = imageInfoMap.get(url) ?? {
          score: 0,
          captions: new Set<string>(),
          headings: new Set<string>(),
          isOriginalMatch: false,
        }
        const cap = captions[i]
        if (cap) entry.captions.add(cap)
        for (const h of headings) {
          if (h) entry.headings.add(h)
        }
        entry.score = Math.max(entry.score, chunk.score)
        entry.isOriginalMatch = entry.isOriginalMatch || chunkIsOriginal
        imageInfoMap.set(url, entry)
      }
    }

    const topImages = Array.from(imageInfoMap.entries())
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 20)
    const imageCandidates: ImageCandidate[] = topImages.map(([url, info], index) => {
      const caption = info.captions.values().next().value
      const label = caption || `图${index + 1}`
      return { url, info, label }
    })
    const candidateImageSet = new Set(imageCandidates.map((c) => c.url))
    const candidateLabelMap = new Map(imageCandidates.map((c) => [c.url, c.label]))

    const localImageCatalog = buildImageReferenceCatalog(
      state.finalChunks
        .map((chunk) => chunk.metadata)
        .filter((m): m is PineconeMetadata => !!m)
    )
    const imagesText = imageCandidates
      .map(({ url, label }) => `- 编号: ${label} → ${url}`)
      .join("\n")

    return {
      contextText,
      imagesText,
      imageCandidates,
      imageInfoMap,
      candidateImageSet,
      candidateLabelMap,
      localImageCatalog,
    }
  }

  return new StateGraph(ChatGraphState)
    .addNode("retrieve", retrieveNode)
    .addNode("fill_gaps", fillGapsNode)
    .addNode("assemble_context", assembleContextNode)
    .addEdge(START, "retrieve")
    .addEdge("retrieve", "fill_gaps")
    .addEdge("fill_gaps", "assemble_context")
    .addEdge("assemble_context", END)
    .compile()
}

export interface RunChatGraphInput {
  documentId: string
  question: string
  intent: QueryIntent
}

/**
 * Convenience runner for the route — invokes the graph with an input shape
 * that mirrors the legacy retrieve+assemble call site.
 *
 * Each invocation is tagged with a stable `runName` plus `documentId`/`intent`
 * metadata so traces in LangSmith group cleanly per document and query type.
 * Tracing only emits spans when `LANGCHAIN_TRACING_V2=true` is set in the
 * environment; otherwise the config is a harmless no-op.
 */
export async function runChatGraph(
  input: RunChatGraphInput,
  deps?: ChatGraphDependencies
): Promise<ChatGraphStateType> {
  const graph = buildChatGraph(deps)
  return graph.invoke(input, {
    runName: "chat-graph",
    tags: ["doc-rag-flow", "chat", `intent:${input.intent}`],
    metadata: {
      documentId: input.documentId,
      intent: input.intent,
    },
  })
}
