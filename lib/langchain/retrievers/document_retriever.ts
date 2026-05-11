import { BaseRetriever, type BaseRetrieverInput, type BaseRetrieverInterface } from "@langchain/core/retrievers"
import { BaseDocumentCompressor } from "@langchain/core/retrievers/document_compressors"
import { CallbackManagerForRetrieverRun } from "@langchain/core/callbacks/manager"
import type { DocumentInterface } from "@langchain/core/documents"
import type { EmbeddingsInterface } from "@langchain/core/embeddings"

import {
  NeighborWindowRetriever,
  type NeighborWindowRetrieverFields,
} from "./neighbor_window"
import {
  MultiSignalRerankCompressor,
  type MultiSignalRerankCompressorFields,
} from "@/lib/langchain/rerankers/multi_signal"

export type QueryIntent = "normal" | "enumeration"

interface IntentSettings {
  topK: number
  neighborWindow: number
  maxNeighbors: number
  maxChunks: number
}

const INTENT_SETTINGS: Record<QueryIntent, IntentSettings> = {
  normal: { topK: 30, neighborWindow: 2, maxNeighbors: 20, maxChunks: 30 },
  enumeration: { topK: 80, neighborWindow: 3, maxNeighbors: 60, maxChunks: 60 },
}

export interface GetRetrieverOptions {
  documentId: string
  intent?: QueryIntent
  embeddings?: EmbeddingsInterface
  retrieverOverrides?: Partial<NeighborWindowRetrieverFields>
  rerankerOverrides?: Partial<MultiSignalRerankCompressorFields>
}

/**
 * Factory that returns a chained retriever: NeighborWindowRetriever expands
 * the ±N chunk window, and MultiSignalRerankCompressor applies the existing
 * 6-signal scoring.
 *
 * `intent` selects between the "normal" (top-30, ±2) and "enumeration"
 * (top-80, ±3) presets used by the legacy chat route. Callers can override
 * any individual knob via `retrieverOverrides` / `rerankerOverrides`.
 */
export function getRetriever(options: GetRetrieverOptions): BaseRetriever {
  const intent = options.intent ?? "normal"
  const settings = INTENT_SETTINGS[intent]

  const baseRetriever = new NeighborWindowRetriever({
    documentId: options.documentId,
    topK: settings.topK,
    neighborWindow: settings.neighborWindow,
    maxNeighbors: settings.maxNeighbors,
    embeddings: options.embeddings,
    ...options.retrieverOverrides,
  })

  const baseCompressor = new MultiSignalRerankCompressor({
    documentId: options.documentId,
    maxChunks: settings.maxChunks,
    isEnumerationQuery: intent === "enumeration",
    // Legacy app/api/chat/route.ts:322 sets skipGraphAugmentation = isEnumerationQuery
    // so the enumeration preset must skip graph expansion to match production.
    skipGraphAugmentation: intent === "enumeration",
    ...options.rerankerOverrides,
  })

  return new ContextualCompressionRetriever({ baseRetriever, baseCompressor })
}

interface ContextualCompressionRetrieverFields extends BaseRetrieverInput {
  baseRetriever: BaseRetrieverInterface
  baseCompressor: BaseDocumentCompressor
}

/**
 * Lean reimplementation of the @langchain/classic ContextualCompressionRetriever
 * (which is marked "old abstractions"). Keeps us on @langchain/core only.
 */
export class ContextualCompressionRetriever extends BaseRetriever {
  static lc_name() {
    return "ContextualCompressionRetriever"
  }

  lc_namespace = ["doc_rag_flow", "retrievers", "contextual_compression"]

  baseRetriever: BaseRetrieverInterface
  baseCompressor: BaseDocumentCompressor

  constructor(fields: ContextualCompressionRetrieverFields) {
    super(fields)
    this.baseRetriever = fields.baseRetriever
    this.baseCompressor = fields.baseCompressor
  }

  async _getRelevantDocuments(
    query: string,
    runManager?: CallbackManagerForRetrieverRun
  ): Promise<DocumentInterface[]> {
    const docs = await this.baseRetriever.invoke(query, {
      callbacks: runManager?.getChild("base_retriever"),
    })
    return this.baseCompressor.compressDocuments(
      docs,
      query,
      runManager?.getChild("base_compressor")
    )
  }
}
