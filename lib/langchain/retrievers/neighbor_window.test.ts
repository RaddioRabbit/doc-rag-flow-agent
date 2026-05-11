import { describe, it, expect, vi } from "vitest"
import type { EmbeddingsInterface } from "@langchain/core/embeddings"

import { NeighborWindowRetriever } from "./neighbor_window"
import type { PineconeMetadata } from "@/lib/api/types"

function makeMetadata(documentId: string, chunkIndex: number, text = `c${chunkIndex}`): PineconeMetadata {
  return {
    documentId,
    chunkIndex,
    text,
    headings: [`H${chunkIndex}`],
    imageUrls: [],
    imageCaptions: [],
  }
}

const stubEmbeddings: EmbeddingsInterface = {
  embedQuery: async () => [0.1, 0.2, 0.3],
  embedDocuments: async (documents) => documents.map(() => [0.1, 0.2, 0.3]),
}

describe("NeighborWindowRetriever", () => {
  it("returns matches as Documents and preserves vectorScore on the metadata", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [
        { id: "doc1_5", score: 0.92, metadata: makeMetadata("doc1", 5) },
        { id: "doc1_8", score: 0.81, metadata: makeMetadata("doc1", 8) },
      ],
    })
    const fetchFn = vi.fn().mockResolvedValue([])

    const retriever = new NeighborWindowRetriever({
      documentId: "doc1",
      topK: 2,
      neighborWindow: 0, // disable expansion to isolate match path
      maxNeighbors: 0,
      embeddings: stubEmbeddings,
      queryFn,
      fetchFn,
    })

    const docs = await retriever.invoke("hello")

    expect(queryFn).toHaveBeenCalledWith([0.1, 0.2, 0.3], 2, { documentId: "doc1" })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(docs).toHaveLength(2)
    expect(docs[0].id).toBe("doc1_5")
    expect(docs[0].metadata.chunkIndex).toBe(5)
    expect(docs[0].metadata.vectorScore).toBe(0.92)
    expect(docs[0].metadata.isNeighbor).toBe(false)
    expect(docs[0].pageContent).toBe("c5")
  })

  it("expands ±neighborWindow chunkIndices, skipping those already present", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }],
    })
    const fetchFn = vi.fn(async (ids: string[]) => ids.map((id) => {
      const idx = Number(id.split("_")[1])
      return makeMetadata("doc1", idx)
    }))

    const retriever = new NeighborWindowRetriever({
      documentId: "doc1",
      topK: 1,
      neighborWindow: 2,
      maxNeighbors: 10,
      embeddings: stubEmbeddings,
      queryFn,
      fetchFn,
    })

    await retriever.invoke("query")

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const requestedIds = fetchFn.mock.calls[0][0] as string[]
    // ±2 around chunk 5 → 3, 4, 6, 7 (skipping 5 which is the match itself)
    expect(new Set(requestedIds)).toEqual(
      new Set(["doc1_3", "doc1_4", "doc1_6", "doc1_7"])
    )
  })

  it("caps neighbor expansion at maxNeighbors", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [
        { id: "doc1_10", score: 0.9, metadata: makeMetadata("doc1", 10) },
        { id: "doc1_50", score: 0.8, metadata: makeMetadata("doc1", 50) },
      ],
    })
    const fetchFn = vi.fn(async (ids: string[]) => ids.map((id) => {
      const idx = Number(id.split("_")[1])
      return makeMetadata("doc1", idx)
    }))

    const retriever = new NeighborWindowRetriever({
      documentId: "doc1",
      topK: 2,
      neighborWindow: 3,
      maxNeighbors: 4, // cap before all 12 neighbors are queued
      embeddings: stubEmbeddings,
      queryFn,
      fetchFn,
    })

    await retriever.invoke("query")

    const requestedIds = fetchFn.mock.calls[0][0] as string[]
    expect(requestedIds).toHaveLength(4)
  })

  it("skips negative chunkIndex candidates", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [{ id: "doc1_1", score: 0.9, metadata: makeMetadata("doc1", 1) }],
    })
    const fetchFn = vi.fn().mockResolvedValue([])

    const retriever = new NeighborWindowRetriever({
      documentId: "doc1",
      topK: 1,
      neighborWindow: 3, // would propose -2, -1, 0, 2, 3, 4 around chunk 1
      maxNeighbors: 10,
      embeddings: stubEmbeddings,
      queryFn,
      fetchFn,
    })

    await retriever.invoke("query")

    const requestedIds = fetchFn.mock.calls[0][0] as string[]
    expect(requestedIds).not.toContain("doc1_-1")
    expect(requestedIds).not.toContain("doc1_-2")
    expect(new Set(requestedIds)).toEqual(new Set(["doc1_0", "doc1_2", "doc1_3", "doc1_4"]))
  })

  it("returns an empty array when queryFn yields no matches", async () => {
    const queryFn = vi.fn().mockResolvedValue({ matches: [] })
    const fetchFn = vi.fn()

    const retriever = new NeighborWindowRetriever({
      documentId: "doc1",
      embeddings: stubEmbeddings,
      queryFn,
      fetchFn,
    })

    const docs = await retriever.invoke("query")

    expect(docs).toEqual([])
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it("filters fetched neighbors to the configured documentId", async () => {
    const queryFn = vi.fn().mockResolvedValue({
      matches: [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }],
    })
    const fetchFn = vi.fn().mockResolvedValue([
      makeMetadata("doc1", 4),
      makeMetadata("doc2", 6), // wrong document — must be filtered
      makeMetadata("doc1", 7),
    ])

    const retriever = new NeighborWindowRetriever({
      documentId: "doc1",
      topK: 1,
      neighborWindow: 2,
      maxNeighbors: 10,
      embeddings: stubEmbeddings,
      queryFn,
      fetchFn,
    })

    const docs = await retriever.invoke("query")
    const docIds = docs.map((d) => d.metadata.documentId)
    expect(new Set(docIds)).toEqual(new Set(["doc1"]))
  })
})
