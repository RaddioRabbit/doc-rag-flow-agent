import { BaseDocumentCompressor } from "@langchain/core/retrievers/document_compressors"
import { Document, type DocumentInterface } from "@langchain/core/documents"

import {
  rerankChunks as defaultRerankChunks,
  type RankedChunk,
  type RerankingOptions,
} from "@/lib/reranking"
import type { PineconeMetadata } from "@/lib/api/types"

type RerankFn = typeof defaultRerankChunks

export interface MultiSignalScores {
  combined: number
  vector: number
  graph: number
  entity: number
  relationship: number
  position: number
  keyword: number
}

export interface MultiSignalRerankMetadata extends PineconeMetadata {
  vectorScore?: number
  isNeighbor?: boolean
  scores: MultiSignalScores
}

export interface MultiSignalRerankCompressorFields {
  documentId: string
  vectorWeight?: number
  graphWeight?: number
  entityWeight?: number
  relationshipWeight?: number
  positionWeight?: number
  keywordWeight?: number
  maxChunks?: number
  isEnumerationQuery?: boolean
  skipGraphAugmentation?: boolean
  queryEmbedding?: number[]
  rerankFn?: RerankFn
}

/**
 * Wraps the existing 6-signal reranker (lib/reranking/index.ts) as a LangChain
 * BaseDocumentCompressor. This makes the rerank step composable through
 * ContextualCompressionRetriever while keeping the scoring logic untouched.
 *
 * Component scores are written back to Document.metadata.scores so downstream
 * stages (or future evals) can inspect why a chunk ranked where it did.
 */
export class MultiSignalRerankCompressor extends BaseDocumentCompressor {
  readonly documentId: string
  readonly vectorWeight: number
  readonly graphWeight: number
  readonly entityWeight: number
  readonly relationshipWeight: number
  readonly positionWeight: number
  readonly keywordWeight: number
  readonly maxChunks: number
  readonly isEnumerationQuery: boolean
  readonly skipGraphAugmentation: boolean

  private readonly queryEmbedding?: number[]
  private readonly rerankFn: RerankFn

  constructor(fields: MultiSignalRerankCompressorFields) {
    super()
    this.documentId = fields.documentId
    this.vectorWeight = fields.vectorWeight ?? 1.0
    this.graphWeight = fields.graphWeight ?? 0.8
    this.entityWeight = fields.entityWeight ?? 0.7
    this.relationshipWeight = fields.relationshipWeight ?? 0.6
    this.positionWeight = fields.positionWeight ?? 0.3
    this.keywordWeight = fields.keywordWeight ?? 1.2
    this.maxChunks = fields.maxChunks ?? 15
    this.isEnumerationQuery = fields.isEnumerationQuery ?? false
    this.skipGraphAugmentation = fields.skipGraphAugmentation ?? false
    this.queryEmbedding = fields.queryEmbedding
    this.rerankFn = fields.rerankFn ?? defaultRerankChunks
  }

  async compressDocuments(
    documents: DocumentInterface[],
    query: string
  ): Promise<DocumentInterface<MultiSignalRerankMetadata>[]> {
    if (documents.length === 0) return []

    const initialChunks = documents
      .map((doc) => toInitialChunk(doc))
      .filter((chunk): chunk is { id: string; score: number; metadata: PineconeMetadata } => chunk !== null)

    if (initialChunks.length === 0) return []

    const rerankOptions: RerankingOptions = {
      query,
      documentId: this.documentId,
      vectorWeight: this.vectorWeight,
      graphWeight: this.graphWeight,
      entityWeight: this.entityWeight,
      relationshipWeight: this.relationshipWeight,
      positionWeight: this.positionWeight,
      keywordWeight: this.keywordWeight,
      maxChunks: this.maxChunks,
      isEnumerationQuery: this.isEnumerationQuery,
      skipGraphAugmentation: this.skipGraphAugmentation,
      queryEmbedding: this.queryEmbedding,
    }

    const ranked = await this.rerankFn(initialChunks, rerankOptions)

    return ranked.map((chunk) => toDocument(chunk))
  }
}

function toInitialChunk(
  doc: DocumentInterface
): { id: string; score: number; metadata: PineconeMetadata } | null {
  const metadata = doc.metadata as Partial<PineconeMetadata> & {
    vectorScore?: number
  }
  if (!metadata || typeof metadata.documentId !== "string" || typeof metadata.chunkIndex !== "number") {
    return null
  }

  const id = doc.id ?? `${metadata.documentId}_${metadata.chunkIndex}`
  const score = typeof metadata.vectorScore === "number" ? metadata.vectorScore : 0
  return {
    id,
    score,
    metadata: {
      documentId: metadata.documentId,
      chunkIndex: metadata.chunkIndex,
      text: typeof metadata.text === "string" ? metadata.text : doc.pageContent,
      headings: Array.isArray(metadata.headings) ? metadata.headings : [],
      imageUrls: metadata.imageUrls,
      imageCaptions: metadata.imageCaptions,
      pageNumber: metadata.pageNumber,
      isTableVisionChunk: metadata.isTableVisionChunk,
      isTermSummary: metadata.isTermSummary,
    },
  }
}

function toDocument(chunk: RankedChunk): DocumentInterface<MultiSignalRerankMetadata> {
  return new Document<MultiSignalRerankMetadata>({
    id: chunk.id,
    pageContent: chunk.metadata.text,
    metadata: {
      ...chunk.metadata,
      vectorScore: chunk.vectorScore,
      scores: {
        combined: chunk.score,
        vector: chunk.vectorScore,
        graph: chunk.graphScore,
        entity: chunk.entityScore,
        relationship: chunk.relationshipScore,
        position: chunk.positionScore,
        keyword: chunk.keywordScore,
      },
    },
  })
}
