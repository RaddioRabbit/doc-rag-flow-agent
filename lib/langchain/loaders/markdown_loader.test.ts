import { describe, it, expect } from "vitest"

import { MarkdownLoader } from "./markdown_loader"

describe("MarkdownLoader", () => {
  it("emits one Document per chunk with PineconeMetadata-shaped fields", async () => {
    const markdown = [
      "# Title",
      "",
      "First section paragraph.",
      "",
      "## Subsection",
      "",
      "Second section content with ![](images/foo.png) image.",
    ].join("\n")

    const loader = new MarkdownLoader({
      documentId: "doc1",
      markdown,
      imageUrlMapper: (rel) => `https://cdn.example.com/${rel}`,
    })

    const docs = await loader.load()

    expect(docs.length).toBeGreaterThanOrEqual(2)
    expect(docs[0].pageContent).toContain("Title")
    expect(docs[0].metadata.documentId).toBe("doc1")
    expect(docs[0].metadata.chunkIndex).toBe(0)
    expect(docs[0].metadata.headings[0]).toBe("Title")

    const imageChunk = docs.find((d) => d.metadata.imageUrls.length > 0)
    expect(imageChunk).toBeDefined()
    expect(imageChunk!.metadata.imageUrls[0]).toBe(
      "https://cdn.example.com/images/foo.png"
    )
  })

  it("falls back to raw paths when no imageUrlMapper is provided", async () => {
    const loader = new MarkdownLoader({
      documentId: "doc1",
      markdown: "# H\n\ntext ![](images/foo.png) end",
    })

    const docs = await loader.load()
    const withImage = docs.find((d) => d.metadata.imageUrls.length > 0)
    expect(withImage?.metadata.imageUrls[0]).toBe("images/foo.png")
  })

  it("returns empty array for empty markdown", async () => {
    const loader = new MarkdownLoader({ documentId: "doc1", markdown: "" })
    const docs = await loader.load()
    expect(docs).toEqual([])
  })

  it("assigns sequential chunkIndex values", async () => {
    const markdown = [
      "# A",
      "",
      "para one",
      "",
      "## B",
      "",
      "para two",
      "",
      "## C",
      "",
      "para three",
    ].join("\n")

    const loader = new MarkdownLoader({ documentId: "doc1", markdown })
    const docs = await loader.load()

    expect(docs.map((d) => d.metadata.chunkIndex)).toEqual(
      docs.map((_, i) => i)
    )
  })
})
