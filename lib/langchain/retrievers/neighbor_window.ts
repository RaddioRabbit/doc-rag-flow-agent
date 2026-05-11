import { BaseRetriever, type BaseRetrieverInput } from "@langchain/core/retrievers"
import { Document, type DocumentInterface } from "@langchain/core/documents"
import type { EmbeddingsInterface } from "@langchain/core/embeddings"

import {
  queryVectors as defaultQueryVectors,
  fetchVectorsByIds as defaultFetchVectorsByIds,
} from "@/lib/api/pinecone"
import { BailianEmbeddings } from "@/lib/langchain/embeddings/bailian"
import type { PineconeMetadata } from "@/lib/api/types"

type QueryFn = typeof defaultQueryVectors
type FetchFn = typeof defaultFetchVectorsByIds

export interface NeighborWindowMetadata extends PineconeMetadata {
  vectorScore: number
  isNeighbor: boolean
}

export interface NeighborWindowRetrieverFields extends BaseRetrieverInput {
  documentId: string
  topK?: number
  neighborWindow?: number
  maxNeighbors?: number
  embeddings?: EmbeddingsInterface
  queryFn?: QueryFn
  fetchFn?: FetchFn
}

/**
 * Retrieves chunks for a single document and expands the result with the
 * surrounding ±N chunks (by chunkIndex) so headings, captions, and table
 * fragments split by the chunker can be re-stitched downstream.
 *
 * Mirrors the inline logic that lived at the top of app/api/chat/route.ts —
 * Sprint 2 extracts it without changing behavior. Sprint 3 will wire this
 * into the LangGraph orchestration so the reranker can reuse the query
 * embedding instead of re-embedding (see TODO in compressDocuments).
 */
export class NeighborWindowRetriever extends BaseRetriever<NeighborWindowMetadata> {
  static lc_name() {
    return "NeighborWindowRetriever"
  }

  lc_namespace = ["doc_rag_flow", "retrievers", "neighbor_window"]

  readonly documentId: string
  readonly topK: number
  readonly neighborWindow: number
  readonly maxNeighbors: number

  private readonly embeddings: EmbeddingsInterface
  private readonly queryFn: QueryFn
  private readonly fetchFn: FetchFn

  constructor(fields: NeighborWindowRetrieverFields) {
    super(fields)
    this.documentId = fields.documentId
    this.topK = fields.topK ?? 30
    this.neighborWindow = fields.neighborWindow ?? 2
    this.maxNeighbors = fields.maxNeighbors ?? 20
    this.embeddings = fields.embeddings ?? new BailianEmbeddings()
    this.queryFn = fields.queryFn ?? defaultQueryVectors
    this.fetchFn = fields.fetchFn ?? defaultFetchVectorsByIds
  }

  async _getRelevantDocuments(
    query: string
  ): Promise<DocumentInterface<NeighborWindowMetadata>[]> {
    const queryEmbedding = await this.embeddings.embedQuery(query)

    const { matches } = await this.queryFn(queryEmbedding, this.topK, {
      documentId: this.documentId,
    })

    if (matches.length === 0) return []

    const present = new Set<number>()
    const matchesWithMetadata: { id: string; score: number; metadata: PineconeMetadata }[] = []
    for (const match of matches) {
      if (!match.metadata) continue
      present.add(match.metadata.chunkIndex)
      matchesWithMetadata.push({
        id: match.id,
        score: match.score ?? 0,
        metadata: match.metadata,
      })
    }

    const neighborIds: string[] = []
    for (const match of matchesWithMetadata) {
      const center = match.metadata.chunkIndex
      for (let offset = -this.neighborWindow; offset <= this.neighborWindow; offset++) {
        if (offset === 0) continue
        const candidate = center + offset
        if (candidate < 0 || present.has(candidate)) continue
        present.add(candidate)
        neighborIds.push(`${this.documentId}_${candidate}`)
        if (neighborIds.length >= this.maxNeighbors) break
      }
      if (neighborIds.length >= this.maxNeighbors) break
    }

    const neighborMetadata = neighborIds.length > 0 ? await this.fetchFn(neighborIds) : []

    const documents: DocumentInterface<NeighborWindowMetadata>[] = []
    for (const match of matchesWithMetadata) {
      documents.push(toDocument(match.metadata, match.score, false))
    }
    for (const metadata of neighborMetadata) {
      if (metadata.documentId !== this.documentId) continue
      documents.push(toDocument(metadata, 0, true))
    }

    return documents
  }
}

function toDocument(
  metadata: PineconeMetadata,
  vectorScore: number,
  isNeighbor: boolean
): DocumentInterface<NeighborWindowMetadata> {
  return new Document<NeighborWindowMetadata>({
    id: `${metadata.documentId}_${metadata.chunkIndex}`,
    pageContent: metadata.text,
    metadata: {
      ...metadata,
      vectorScore,
      isNeighbor,
    },
  })
}
