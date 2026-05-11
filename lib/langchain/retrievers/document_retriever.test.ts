import { describe, it, expect, vi } from "vitest"
import type { EmbeddingsInterface } from "@langchain/core/embeddings"

import { getRetriever } from "./document_retriever"
import type { RankedChunk } from "@/lib/reranking"
import type { PineconeMetadata } from "@/lib/api/types"

function makeMetadata(documentId: string, chunkIndex: number): PineconeMetadata {
  return {
    documentId,
    chunkIndex,
    text: `c${chunkIndex}`,
    headings: [`H${chunkIndex}`],
    imageUrls: [],
    imageCaptions: [],
  }
}

const stubEmbeddings: EmbeddingsInterface = {
  embedQuery: async () => [0.1, 0.2, 0.3],
  embedDocuments: async (documents) => documents.map(() => [0.1, 0.2, 0.3]),
}

describe("getRetriever", () => {
  it("chains NeighborWindowRetriever and MultiSignalRerankCompressor end-to-end", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }],
    })
    const fetchFn = vi.fn().mockResolvedValue([])
    type InitialChunk = { id: string; score: number; metadata?: PineconeMetadata }
    const rerankFn = vi.fn(async (initialChunks: InitialChunk[]): Promise<RankedChunk[]> =>
      initialChunks.map((chunk) => ({
        id: chunk.id,
        score: chunk.score + 1,
        vectorScore: chunk.score,
        graphScore: 0,
        entityScore: 0,
        relationshipScore: 0,
        positionScore: 0,
        keywordScore: 0,
        metadata: chunk.metadata as PineconeMetadata,
      }))
    )

    const retriever = getRetriever({
      documentId: "doc1",
      intent: "normal",
      embeddings: stubEmbeddings,
      retrieverOverrides: { queryFn, fetchFn, neighborWindow: 0, maxNeighbors: 0 },
      rerankerOverrides: { rerankFn },
    })

    const docs = await retriever.invoke("query")

    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(rerankFn).toHaveBeenCalledTimes(1)
    expect(docs).toHaveLength(1)
    expect(docs[0].id).toBe("doc1_5")
    // Reranker bumped the combined score; we expose it on metadata.scores.combined.
    expect((docs[0].metadata as { scores: { combined: number } }).scores.combined).toBeCloseTo(1.9)
  })

  it("applies enumeration intent presets (topK=80, neighborWindow=3, maxChunks=60)", async () => {
    const queryFn = vi.fn().mockResolvedValue({ matches: [] })
    const fetchFn = vi.fn()
    const rerankFn = vi.fn().mockResolvedValue([])

    const retriever = getRetriever({
      documentId: "doc1",
      intent: "enumeration",
      embeddings: stubEmbeddings,
      retrieverOverrides: { queryFn, fetchFn },
      rerankerOverrides: { rerankFn },
    })

    await retriever.invoke("有哪些 X")

    expect(queryFn).toHaveBeenCalledWith([0.1, 0.2, 0.3], 80, { documentId: "doc1" })
  })

  it("applies normal intent presets (topK=30) by default", async () => {
    const queryFn = vi.fn().mockResolvedValue({ matches: [] })
    const fetchFn = vi.fn()
    const rerankFn = vi.fn().mockResolvedValue([])

    const retriever = getRetriever({
      documentId: "doc1",
      embeddings: stubEmbeddings,
      retrieverOverrides: { queryFn, fetchFn },
      rerankerOverrides: { rerankFn },
    })

    await retriever.invoke("a question")

    expect(queryFn).toHaveBeenCalledWith([0.1, 0.2, 0.3], 30, { documentId: "doc1" })
  })

  it("returns [] when there are no matches and skips the reranker", async () => {
    const queryFn = vi.fn().mockResolvedValue({ matches: [] })
    const fetchFn = vi.fn()
    const rerankFn = vi.fn()

    const retriever = getRetriever({
      documentId: "doc1",
      embeddings: stubEmbeddings,
      retrieverOverrides: { queryFn, fetchFn },
      rerankerOverrides: { rerankFn },
    })

    const docs = await retriever.invoke("a question")

    expect(docs).toEqual([])
    expect(rerankFn).not.toHaveBeenCalled()
  })

  it("forwards skipGraphAugmentation=true for enumeration intent (matches legacy chat route)", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }],
    })
    const fetchFn = vi.fn().mockResolvedValue([])
    const rerankFn = vi.fn().mockResolvedValue([])

    const retriever = getRetriever({
      documentId: "doc1",
      intent: "enumeration",
      embeddings: stubEmbeddings,
      retrieverOverrides: { queryFn, fetchFn },
      rerankerOverrides: { rerankFn },
    })

    await retriever.invoke("有哪些 X")

    const [, options] = rerankFn.mock.calls[0]
    expect(options.skipGraphAugmentation).toBe(true)
    expect(options.isEnumerationQuery).toBe(true)
  })

  it("forwards skipGraphAugmentation=false for normal intent", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }],
    })
    const fetchFn = vi.fn().mockResolvedValue([])
    const rerankFn = vi.fn().mockResolvedValue([])

    const retriever = getRetriever({
      documentId: "doc1",
      embeddings: stubEmbeddings,
      retrieverOverrides: { queryFn, fetchFn },
      rerankerOverrides: { rerankFn },
    })

    await retriever.invoke("a question")

    const [, options] = rerankFn.mock.calls[0]
    expect(options.skipGraphAugmentation).toBe(false)
    expect(options.isEnumerationQuery).toBe(false)
  })
})
