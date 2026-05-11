import { describe, it, expect, vi } from "vitest"

import { DocxLoader } from "./docx_loader"

describe("DocxLoader", () => {
  it("converts DOCX buffer via mammoth and chunks the resulting markdown", async () => {
    const convertToMarkdown = vi.fn(
      async (_input: { buffer: Buffer }) => ({
        value: "# Heading\n\nContent line one.\n\n## Sub\n\nContent line two.",
      })
    )

    const loader = new DocxLoader({
      documentId: "doc1",
      buffer: Buffer.from("ignored"),
      convertToMarkdown,
    })

    const docs = await loader.load()

    expect(convertToMarkdown).toHaveBeenCalledTimes(1)
    expect(convertToMarkdown.mock.calls[0]?.[0]?.buffer).toBeInstanceOf(Buffer)
    expect(docs.length).toBeGreaterThanOrEqual(2)
    expect(docs[0]!.metadata.documentId).toBe("doc1")
    expect(docs[0]!.metadata.chunkIndex).toBe(0)
    expect(docs[0]!.metadata.headings[0]).toBe("Heading")
  })

  it("caches the markdown so repeated load() / getMarkdown() share one mammoth call", async () => {
    const convertToMarkdown = vi.fn(
      async (_input: { buffer: Buffer }) => ({ value: "# Heading\n\nText." })
    )

    const loader = new DocxLoader({
      documentId: "doc1",
      buffer: Buffer.from("ignored"),
      convertToMarkdown,
    })

    const md1 = await loader.getMarkdown()
    await loader.load()
    const md2 = await loader.getMarkdown()

    expect(convertToMarkdown).toHaveBeenCalledTimes(1)
    expect(md1).toBe(md2)
  })

  it("forwards imageUrlMapper to the chunker", async () => {
    const convertToMarkdown = vi.fn(
      async (_input: { buffer: Buffer }) => ({
        value: "# H\n\ntext ![](images/a.png) end",
      })
    )

    const loader = new DocxLoader({
      documentId: "doc1",
      buffer: Buffer.from("x"),
      imageUrlMapper: (rel) => `https://cdn/${rel}`,
      convertToMarkdown,
    })

    const docs = await loader.load()
    const withImage = docs.find((d) => d.metadata.imageUrls.length > 0)
    expect(withImage?.metadata.imageUrls[0]).toBe("https://cdn/images/a.png")
  })
})
