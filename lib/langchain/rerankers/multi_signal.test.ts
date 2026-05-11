import { describe, it, expect, vi } from "vitest"
import { Document } from "@langchain/core/documents"

import { MultiSignalRerankCompressor } from "./multi_signal"
import type { RankedChunk } from "@/lib/reranking"
import type { PineconeMetadata } from "@/lib/api/types"

function makeDocument(documentId: string, chunkIndex: number, vectorScore = 0) {
  const metadata: PineconeMetadata & { vectorScore?: number; isNeighbor?: boolean } = {
    documentId,
    chunkIndex,
    text: `c${chunkIndex}`,
    headings: [`H${chunkIndex}`],
    imageUrls: [],
    imageCaptions: [],
    vectorScore,
    isNeighbor: vectorScore === 0,
  }
  return new Document({
    id: `${documentId}_${chunkIndex}`,
    pageContent: metadata.text,
    metadata,
  })
}

function makeRanked(chunkIndex: number, combined: number): RankedChunk {
  return {
    id: `doc1_${chunkIndex}`,
    score: combined,
    vectorScore: 0.5,
    graphScore: 0.4,
    entityScore: 0.3,
    relationshipScore: 0.2,
    positionScore: 0.1,
    keywordScore: 0.6,
    metadata: {
      documentId: "doc1",
      chunkIndex,
      text: `c${chunkIndex}`,
      headings: [`H${chunkIndex}`],
      imageUrls: [],
      imageCaptions: [],
    },
  }
}

describe("MultiSignalRerankCompressor", () => {
  it("returns [] for empty input without invoking the rerank function", async () => {
    const rerankFn = vi.fn()
    const compressor = new MultiSignalRerankCompressor({
      documentId: "doc1",
      rerankFn,
    })

    const result = await compressor.compressDocuments([], "any query")

    expect(result).toEqual([])
    expect(rerankFn).not.toHaveBeenCalled()
  })

  it("converts Documents into the rerank input shape and back, attaching component scores", async () => {
    const ranked = [makeRanked(5, 0.95), makeRanked(7, 0.82)]
    const rerankFn = vi.fn().mockResolvedValue(ranked)

    const compressor = new MultiSignalRerankCompressor({
      documentId: "doc1",
      rerankFn,
    })

    const docs = [makeDocument("doc1", 5, 0.9), makeDocument("doc1", 7, 0.85)]
    const result = await compressor.compressDocuments(docs, "what is X?")

    expect(rerankFn).toHaveBeenCalledTimes(1)
    const [initialChunks, options] = rerankFn.mock.calls[0]
    expect(initialChunks).toEqual([
      {
        id: "doc1_5",
        score: 0.9,
        metadata: expect.objectContaining({ documentId: "doc1", chunkIndex: 5, text: "c5" }),
      },
      {
        id: "doc1_7",
        score: 0.85,
        metadata: expect.objectContaining({ documentId: "doc1", chunkIndex: 7, text: "c7" }),
      },
    ])
    expect(options.query).toBe("what is X?")
    expect(options.documentId).toBe("doc1")

    expect(result).toHaveLength(2)
    expect(result[0].id).toBe("doc1_5")
    expect(result[0].pageContent).toBe("c5")
    expect(result[0].metadata.scores).toEqual({
      combined: 0.95,
      vector: 0.5,
      graph: 0.4,
      entity: 0.3,
      relationship: 0.2,
      position: 0.1,
      keyword: 0.6,
    })
  })

  it("forwards weights, maxChunks, and enumeration flag to the rerank function", async () => {
    const rerankFn = vi.fn().mockResolvedValue([])

    const compressor = new MultiSignalRerankCompressor({
      documentId: "doc1",
      vectorWeight: 0.55,
      graphWeight: 0.66,
      entityWeight: 0.77,
      relationshipWeight: 0.88,
      positionWeight: 0.99,
      keywordWeight: 1.11,
      maxChunks: 42,
      isEnumerationQuery: true,
      skipGraphAugmentation: true,
      queryEmbedding: [0.5, 0.5],
      rerankFn,
    })

    await compressor.compressDocuments([makeDocument("doc1", 1)], "q")

    const [, options] = rerankFn.mock.calls[0]
    expect(options).toMatchObject({
      vectorWeight: 0.55,
      graphWeight: 0.66,
      entityWeight: 0.77,
      relationshipWeight: 0.88,
      positionWeight: 0.99,
      keywordWeight: 1.11,
      maxChunks: 42,
      isEnumerationQuery: true,
      skipGraphAugmentation: true,
      queryEmbedding: [0.5, 0.5],
    })
  })

  it("skips Documents whose metadata is missing required fields", async () => {
    const rerankFn = vi.fn().mockResolvedValue([])

    const compressor = new MultiSignalRerankCompressor({
      documentId: "doc1",
      rerankFn,
    })

    const malformed = new Document({
      id: "bad_1",
      pageContent: "x",
      metadata: { somethingElse: true },
    })

    await compressor.compressDocuments([malformed], "q")

    expect(rerankFn).not.toHaveBeenCalled()
  })

  it("uses safe defaults (vectorScore=0) when the source Document lacks it", async () => {
    const rerankFn = vi.fn().mockResolvedValue([])

    const compressor = new MultiSignalRerankCompressor({
      documentId: "doc1",
      rerankFn,
    })

    const docWithoutScore = new Document({
      id: "doc1_3",
      pageContent: "c3",
      metadata: {
        documentId: "doc1",
        chunkIndex: 3,
        text: "c3",
        headings: ["H3"],
      },
    })

    await compressor.compressDocuments([docWithoutScore], "q")

    const [initialChunks] = rerankFn.mock.calls[0]
    expect(initialChunks[0].score).toBe(0)
  })
})
