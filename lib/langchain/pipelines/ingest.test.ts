import { describe, it, expect, vi } from "vitest"
import { Document } from "@langchain/core/documents"
import { BaseDocumentLoader } from "@langchain/core/document_loaders/base"

import { runIngestPipeline } from "./ingest"
import type { LoaderMetadata } from "@/lib/langchain/loaders"
import type { upsertVectors as defaultUpsertVectors } from "@/lib/api/pinecone"
import type { PineconeMetadata } from "@/lib/api/types"

type UpsertVector = Parameters<typeof defaultUpsertVectors>[0][number]
type CapturedVector = {
  id: string
  values: number[]
  metadata: PineconeMetadata
}

function captureVectors(
  fn: ReturnType<typeof makeDeps>["upsertVectors"]
): CapturedVector[] {
  return (fn.mock.calls[0]?.[0] ?? []) as unknown as CapturedVector[]
}

class StubLoader extends BaseDocumentLoader {
  constructor(private readonly docs: Document<LoaderMetadata>[]) {
    super()
  }
  async load(): Promise<Document<LoaderMetadata>[]> {
    return this.docs
  }
}

function makeDoc(
  documentId: string,
  chunkIndex: number,
  text: string,
  imageUrls: string[] = []
): Document<LoaderMetadata> {
  return new Document<LoaderMetadata>({
    pageContent: text,
    metadata: {
      documentId,
      chunkIndex,
      text,
      headings: ["Chapter A"],
      imageUrls,
    },
  })
}

function makeDeps() {
  return {
    embedTexts: vi.fn(async (texts: string[]) =>
      texts.map((_, i) => [0.1 * (i + 1), 0.2, 0.3])
    ),
    upsertVectors: vi.fn(async (_vectors: UpsertVector[]) => undefined),
    deleteVectorsByDocumentId: vi.fn(
      async (_documentId: string) => undefined
    ),
  }
}

describe("runIngestPipeline", () => {
  it("loads docs, deletes old vectors, embeds and upserts new ones", async () => {
    const loader = new StubLoader([
      makeDoc("doc1", 0, "first chunk text"),
      makeDoc("doc1", 1, "second chunk text"),
    ])
    const deps = makeDeps()

    const result = await runIngestPipeline(
      {
        documentId: "doc1",
        loader,
        sourceMarkdown: "# Title\n\nplain content.",
      },
      deps
    )

    expect(result).toMatchObject({
      textChunks: 2,
      visionChunks: 0,
      termSummaryChunk: false,
      totalUpserted: 2,
    })
    expect(deps.deleteVectorsByDocumentId).toHaveBeenCalledWith("doc1")
    expect(deps.embedTexts).toHaveBeenCalledTimes(1)
    expect(deps.upsertVectors).toHaveBeenCalledTimes(1)

    const vectors = captureVectors(deps.upsertVectors)
    expect(vectors).toHaveLength(2)
    expect(vectors[0]!.id).toBe("doc1_0")
    expect(vectors[1]!.id).toBe("doc1_1")
    expect(vectors[0]!.metadata.documentId).toBe("doc1")
    expect(vectors[0]!.metadata.chunkIndex).toBe(0)
    expect(vectors[0]!.metadata.text).toBe("first chunk text")
    expect(vectors[0]!.metadata.isTableVisionChunk).toBe(false)
    expect(vectors[0]!.metadata.isTermSummary).toBe(false)
  })

  it("appends vision chunks for table image URLs and inherits last text chunk's headings", async () => {
    const loader = new StubLoader([
      new Document<LoaderMetadata>({
        pageContent: "section text",
        metadata: {
          documentId: "doc1",
          chunkIndex: 0,
          text: "section text",
          headings: ["Chapter A", "Section 1"],
          imageUrls: [],
        },
      }),
    ])
    const deps = makeDeps()
    const describeImage = vi.fn(async (url: string) => {
      if (url.endsWith("a.png")) return "图1.1 表格说明 A"
      if (url.endsWith("b.png")) return "图1.2 表格说明 B"
      return null
    })

    const result = await runIngestPipeline(
      {
        documentId: "doc1",
        loader,
        sourceMarkdown: "# Title\n\nbody",
        tableImageUrls: ["https://cdn/a.png", "https://cdn/b.png"],
        describeImage,
      },
      deps
    )

    expect(result.visionChunks).toBe(2)
    expect(result.totalUpserted).toBe(3) // 1 text + 2 vision

    const vectors = captureVectors(deps.upsertVectors)
    expect(vectors[1]!.metadata.isTableVisionChunk).toBe(true)
    expect(vectors[1]!.metadata.headings).toEqual(["Chapter A", "Section 1"])
    expect(vectors[1]!.metadata.text).toContain(
      "[章节上下文: Chapter A > Section 1]"
    )
    expect(vectors[1]!.metadata.imageUrls).toEqual(["https://cdn/a.png"])
    expect(vectors[1]!.metadata.imageCaptions).toEqual(["图1.1"])
  })

  it("skips vision chunks when describeImage returns null or busy placeholder", async () => {
    const loader = new StubLoader([makeDoc("doc1", 0, "text")])
    const deps = makeDeps()
    const describeImage = vi.fn(async (url: string) => {
      if (url.endsWith("busy.png"))
        return "[图片内容因服务繁忙暂无法识别]"
      if (url.endsWith("null.png")) return null
      return "图1.1 ok"
    })

    const result = await runIngestPipeline(
      {
        documentId: "doc1",
        loader,
        sourceMarkdown: "x",
        tableImageUrls: [
          "https://cdn/null.png",
          "https://cdn/busy.png",
          "https://cdn/ok.png",
        ],
        describeImage,
      },
      deps
    )

    expect(result.visionChunks).toBe(1)
    expect(describeImage).toHaveBeenCalledTimes(3)
  })

  it("emits a term-summary chunk when numbered terms are present", async () => {
    const loader = new StubLoader([makeDoc("doc1", 0, "intro")])
    const deps = makeDeps()
    const sourceMarkdown = [
      "# Standards",
      "",
      "4.2.1 城市绿地系统规划 urban green space system planning",
      "",
      "4.2.2 公园绿地 park green",
      "",
      "Some explanation text.",
    ].join("\n")

    const result = await runIngestPipeline(
      { documentId: "doc1", loader, sourceMarkdown },
      deps
    )

    expect(result.termSummaryChunk).toBe(true)
    expect(result.totalUpserted).toBe(2) // 1 text + 1 summary

    const vectors = captureVectors(deps.upsertVectors)
    const summary = vectors[1]!
    expect(summary.metadata.isTermSummary).toBe(true)
    expect(summary.metadata.text).toContain("4.2.1")
    expect(summary.metadata.text).toContain("4.2.2")
    expect(summary.metadata.text).toContain("[文档术语与定义汇总]")
  })

  it("returns early without embedding when no chunks are produced", async () => {
    const loader = new StubLoader([])
    const deps = makeDeps()

    const result = await runIngestPipeline(
      { documentId: "doc1", loader, sourceMarkdown: "" },
      deps
    )

    expect(result).toMatchObject({
      textChunks: 0,
      visionChunks: 0,
      termSummaryChunk: false,
      totalUpserted: 0,
    })
    expect(deps.embedTexts).not.toHaveBeenCalled()
    expect(deps.upsertVectors).not.toHaveBeenCalled()
  })

  it("re-sequences chunkIndex across text + vision + summary", async () => {
    const loader = new StubLoader([
      makeDoc("doc1", 0, "first"),
      makeDoc("doc1", 1, "second"),
    ])
    const deps = makeDeps()
    const describeImage = vi.fn(async () => "图1.1 desc")

    await runIngestPipeline(
      {
        documentId: "doc1",
        loader,
        sourceMarkdown: "4.2.1 term name\n\nbody",
        tableImageUrls: ["https://cdn/x.png"],
        describeImage,
      },
      deps
    )

    const vectors = captureVectors(deps.upsertVectors)
    expect(vectors.map((v) => v.metadata.chunkIndex)).toEqual([0, 1, 2, 3])
    expect(vectors.map((v) => v.id)).toEqual([
      "doc1_0",
      "doc1_1",
      "doc1_2",
      "doc1_3",
    ])
  })

  it("continues even if deleteVectorsByDocumentId throws", async () => {
    const loader = new StubLoader([makeDoc("doc1", 0, "text")])
    const deps = makeDeps()
    deps.deleteVectorsByDocumentId.mockRejectedValueOnce(
      new Error("transient pinecone hiccup")
    )

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await runIngestPipeline(
      { documentId: "doc1", loader, sourceMarkdown: "" },
      deps
    )
    consoleSpy.mockRestore()

    expect(result.totalUpserted).toBe(1)
    expect(deps.upsertVectors).toHaveBeenCalledTimes(1)
  })
})
