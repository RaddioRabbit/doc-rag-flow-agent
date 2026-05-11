import { describe, it, expect } from "vitest"

import { MineruPdfLoader } from "./mineru_pdf_loader"

describe("MineruPdfLoader", () => {
  it("chunks post-MinerU markdown into Documents matching legacy metadata", async () => {
    const markdown = [
      "# Doc",
      "",
      "Section paragraph one.",
      "",
      "## Sub",
      "",
      "Section paragraph two with table image: <img src=\"images/table_1.png\" />",
    ].join("\n")

    const loader = new MineruPdfLoader({
      documentId: "doc1",
      markdown,
      imageUrlMapper: (rel) => `https://cdn/${rel}`,
    })

    const docs = await loader.load()

    expect(docs.length).toBeGreaterThanOrEqual(2)
    expect(docs[0].metadata.documentId).toBe("doc1")
    expect(docs[0].metadata.chunkIndex).toBe(0)

    const tableChunk = docs.find((d) => d.metadata.imageUrls.length > 0)
    expect(tableChunk).toBeDefined()
    expect(tableChunk!.metadata.imageUrls[0]).toBe("https://cdn/images/table_1.png")
  })

  it("returns empty array when MinerU produced empty markdown", async () => {
    const loader = new MineruPdfLoader({ documentId: "doc1", markdown: "" })
    expect(await loader.load()).toEqual([])
  })
})
