import { describe, it, expect, vi } from "vitest"

import { buildChatGraph, runChatGraph, type ChatGraphDependencies } from "./chat_graph"
import type { RankedChunk } from "@/lib/reranking"
import type { PineconeMetadata } from "@/lib/api/types"

function makeMetadata(
  documentId: string,
  chunkIndex: number,
  overrides: Partial<PineconeMetadata> = {}
): PineconeMetadata {
  return {
    documentId,
    chunkIndex,
    text: `c${chunkIndex}`,
    headings: [`H${chunkIndex}`],
    imageUrls: [],
    imageCaptions: [],
    ...overrides,
  }
}

function makeRanked(documentId: string, chunkIndex: number, score = 0.9): RankedChunk {
  return {
    id: `${documentId}_${chunkIndex}`,
    score,
    vectorScore: score,
    graphScore: 0,
    entityScore: 0,
    relationshipScore: 0,
    positionScore: 0,
    keywordScore: 0,
    metadata: makeMetadata(documentId, chunkIndex),
  }
}

interface StubDeps {
  embedTexts: ReturnType<typeof vi.fn>
  queryVectors: ReturnType<typeof vi.fn>
  fetchVectorsByIds: ReturnType<typeof vi.fn>
  rerankChunks: ReturnType<typeof vi.fn>
  deduplicateChunks: ReturnType<typeof vi.fn>
  fillGapsForListQuery: ReturnType<typeof vi.fn>
  enhanceContextWithGraph: ReturnType<typeof vi.fn>
}

function makeStubs(overrides: Partial<StubDeps> = {}): {
  deps: ChatGraphDependencies
  stubs: StubDeps
} {
  const stubs: StubDeps = {
    embedTexts: vi.fn().mockResolvedValue([[0.1, 0.2, 0.3]]),
    queryVectors: vi.fn().mockResolvedValue({ matches: [] }),
    fetchVectorsByIds: vi.fn().mockResolvedValue([]),
    rerankChunks: vi.fn().mockResolvedValue([]),
    deduplicateChunks: vi.fn((chunks: RankedChunk[]) => chunks),
    fillGapsForListQuery: vi.fn(async (chunks: RankedChunk[]) => chunks),
    enhanceContextWithGraph: vi.fn().mockResolvedValue({
      enhancedChunks: [],
      contextText: "",
      relatedEntities: [],
    }),
    ...overrides,
  }
  const deps = stubs as unknown as ChatGraphDependencies
  return { deps, stubs }
}

describe("chat_graph", () => {
  it("returns empty state when there are no Pinecone matches", async () => {
    const { deps, stubs } = makeStubs()

    const result = await runChatGraph(
      { documentId: "doc1", question: "q", intent: "normal" },
      deps
    )

    expect(stubs.embedTexts).toHaveBeenCalledTimes(1)
    expect(stubs.queryVectors).toHaveBeenCalledTimes(1)
    expect(stubs.rerankChunks).not.toHaveBeenCalled()
    expect(stubs.fillGapsForListQuery).not.toHaveBeenCalled()
    expect(stubs.enhanceContextWithGraph).not.toHaveBeenCalled()
    expect(result.matches).toEqual([])
    expect(result.rankedChunks).toEqual([])
    expect(result.finalChunks).toEqual([])
    expect(result.contextText).toBe("")
    expect(result.imagesText).toBe("")
    expect(result.imageCandidates).toEqual([])
  })

  it("normal intent: topK=30, neighborWindow=2, skipGraphAugmentation=false, no fill_gaps", async () => {
    const matches = [
      { id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) },
    ]
    const { deps, stubs } = makeStubs({
      queryVectors: vi.fn().mockResolvedValue({ matches }),
      rerankChunks: vi.fn().mockResolvedValue([makeRanked("doc1", 5)]),
    })

    await runChatGraph({ documentId: "doc1", question: "q", intent: "normal" }, deps)

    expect(stubs.queryVectors).toHaveBeenCalledWith([0.1, 0.2, 0.3], 30, {
      documentId: "doc1",
    })
    const [, rerankOpts] = stubs.rerankChunks.mock.calls[0]
    expect(rerankOpts).toMatchObject({
      maxChunks: 30,
      isEnumerationQuery: false,
      skipGraphAugmentation: false,
    })
    expect(stubs.fillGapsForListQuery).not.toHaveBeenCalled()
    expect(stubs.deduplicateChunks).not.toHaveBeenCalled()
  })

  it("enumeration intent: topK=80, neighborWindow=3, skipGraphAugmentation=true, runs fill_gaps + dedup", async () => {
    const matches = [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }]
    const ranked = [makeRanked("doc1", 5)]
    const { deps, stubs } = makeStubs({
      queryVectors: vi.fn().mockResolvedValue({ matches }),
      rerankChunks: vi.fn().mockResolvedValue(ranked),
      fillGapsForListQuery: vi.fn().mockResolvedValue([
        ...ranked,
        makeRanked("doc1", 6, 0.1),
      ]),
    })

    const result = await runChatGraph(
      { documentId: "doc1", question: "有哪些 X", intent: "enumeration" },
      deps
    )

    expect(stubs.queryVectors).toHaveBeenCalledWith([0.1, 0.2, 0.3], 80, {
      documentId: "doc1",
    })
    expect(stubs.fillGapsForListQuery).toHaveBeenCalledTimes(1)
    expect(stubs.deduplicateChunks).toHaveBeenCalledTimes(1)
    const [, rerankOpts] = stubs.rerankChunks.mock.calls[0]
    expect(rerankOpts).toMatchObject({
      maxChunks: 60,
      isEnumerationQuery: true,
      skipGraphAugmentation: true,
    })
    expect(result.finalChunks).toHaveLength(2)
  })

  it("expands neighbors via fetchVectorsByIds and respects maxNeighborChunks", async () => {
    const matches = [
      { id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) },
    ]
    const fetchFn = vi
      .fn()
      .mockResolvedValue([makeMetadata("doc1", 4), makeMetadata("doc1", 6)])

    const { deps, stubs } = makeStubs({
      queryVectors: vi.fn().mockResolvedValue({ matches }),
      fetchVectorsByIds: fetchFn,
      rerankChunks: vi.fn().mockResolvedValue([]),
    })

    await runChatGraph({ documentId: "doc1", question: "q", intent: "normal" }, deps)

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const requestedIds = fetchFn.mock.calls[0][0]
    // neighborWindow=2 around chunkIndex 5 → [3, 4, 6, 7]
    expect(new Set(requestedIds)).toEqual(
      new Set(["doc1_3", "doc1_4", "doc1_6", "doc1_7"])
    )

    const [initialChunks] = stubs.rerankChunks.mock.calls[0]
    expect(initialChunks).toHaveLength(3) // 1 original + 2 neighbors returned
  })

  it("assembles image candidates from finalChunks and tags originals via matches", async () => {
    const matches = [
      { id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) },
    ]
    const ranked = [
      {
        ...makeRanked("doc1", 5),
        metadata: makeMetadata("doc1", 5, {
          imageUrls: ["https://cdn/img/a.png"],
          imageCaptions: ["图1.1"],
          headings: ["第一节"],
        }),
      },
      {
        ...makeRanked("doc1", 6, 0.4),
        metadata: makeMetadata("doc1", 6, {
          imageUrls: ["https://cdn/img/b.png"],
          imageCaptions: ["图1.2"],
        }),
      },
    ]
    const { deps } = makeStubs({
      queryVectors: vi.fn().mockResolvedValue({ matches }),
      rerankChunks: vi.fn().mockResolvedValue(ranked),
      enhanceContextWithGraph: vi.fn().mockResolvedValue({
        enhancedChunks: ranked,
        contextText: "[段落 1]\nc5\n\n[段落 2]\nc6",
        relatedEntities: [],
      }),
    })

    const result = await runChatGraph(
      { documentId: "doc1", question: "q", intent: "normal" },
      deps
    )

    expect(result.contextText).toContain("c5")
    expect(result.imageCandidates).toHaveLength(2)
    expect(result.imageCandidates[0]).toMatchObject({
      url: "https://cdn/img/a.png",
      label: "图1.1",
    })
    // doc1_5 is in matches → original; doc1_6 is not → neighbor.
    expect(result.imageCandidates[0].info.isOriginalMatch).toBe(true)
    expect(result.imageCandidates[1].info.isOriginalMatch).toBe(false)
    expect(result.candidateImageSet.has("https://cdn/img/a.png")).toBe(true)
    expect(result.candidateLabelMap.get("https://cdn/img/b.png")).toBe("图1.2")
    expect(result.imagesText).toContain("图1.1")
    expect(result.imagesText).toContain("https://cdn/img/a.png")
  })

  it("forwards enumeration-specific options to enhanceContextWithGraph", async () => {
    const matches = [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }]
    const ranked = [makeRanked("doc1", 5)]
    const enhance = vi.fn().mockResolvedValue({
      enhancedChunks: ranked,
      contextText: "ctx",
      relatedEntities: [],
    })
    const { deps } = makeStubs({
      queryVectors: vi.fn().mockResolvedValue({ matches }),
      rerankChunks: vi.fn().mockResolvedValue(ranked),
      fillGapsForListQuery: vi.fn().mockResolvedValue(ranked),
      enhanceContextWithGraph: enhance,
    })

    await runChatGraph(
      { documentId: "doc1", question: "有哪些 X", intent: "enumeration" },
      deps
    )

    expect(enhance).toHaveBeenCalledTimes(1)
    const [, enhanceOpts] = enhance.mock.calls[0]
    expect(enhanceOpts).toMatchObject({
      query: "有哪些 X",
      documentId: "doc1",
      expandNeighbors: true,
      maxChunks: 60,
      maxContextTokens: 9000,
      skipRelatedEntities: true,
    })
  })

  it("forwards normal-specific options to enhanceContextWithGraph", async () => {
    const matches = [{ id: "doc1_5", score: 0.9, metadata: makeMetadata("doc1", 5) }]
    const ranked = [makeRanked("doc1", 5)]
    const enhance = vi.fn().mockResolvedValue({
      enhancedChunks: ranked,
      contextText: "ctx",
      relatedEntities: [],
    })
    const { deps } = makeStubs({
      queryVectors: vi.fn().mockResolvedValue({ matches }),
      rerankChunks: vi.fn().mockResolvedValue(ranked),
      enhanceContextWithGraph: enhance,
    })

    await runChatGraph({ documentId: "doc1", question: "q", intent: "normal" }, deps)

    const [, enhanceOpts] = enhance.mock.calls[0]
    expect(enhanceOpts).toMatchObject({
      expandNeighbors: false,
      maxChunks: 30,
      maxContextTokens: 6000,
      skipRelatedEntities: false,
    })
  })

  it("buildChatGraph composes a runnable graph (END after assemble_context)", async () => {
    const { deps } = makeStubs()
    const graph = buildChatGraph(deps)
    const result = await graph.invoke({
      documentId: "doc1",
      question: "q",
      intent: "normal",
    })
    expect(result.contextText).toBe("")
    expect(result.imageCandidates).toEqual([])
  })
})
