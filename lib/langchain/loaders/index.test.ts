import { describe, it, expect, vi } from "vitest"

import {
  DocxLoader,
  MarkdownLoader,
  MineruPdfLoader,
  getLoader,
  isSupportedFileType,
} from "./index"

describe("getLoader", () => {
  it("returns MineruPdfLoader for fileType=pdf", () => {
    const loader = getLoader({
      fileType: "pdf",
      documentId: "doc1",
      markdown: "# H\n\ntext",
    })
    expect(loader).toBeInstanceOf(MineruPdfLoader)
  })

  it("returns DocxLoader for fileType=doc and docx", () => {
    const docx = getLoader({
      fileType: "docx",
      documentId: "doc1",
      buffer: Buffer.from("x"),
      convertToMarkdown: vi.fn(async () => ({ value: "# H\n\ntext" })),
    })
    expect(docx).toBeInstanceOf(DocxLoader)

    const doc = getLoader({
      fileType: "doc",
      documentId: "doc1",
      buffer: Buffer.from("x"),
      convertToMarkdown: vi.fn(async () => ({ value: "# H\n\ntext" })),
    })
    expect(doc).toBeInstanceOf(DocxLoader)
  })

  it("returns MarkdownLoader for fileType=md and txt", () => {
    const md = getLoader({
      fileType: "md",
      documentId: "doc1",
      markdown: "# H\n\ntext",
    })
    expect(md).toBeInstanceOf(MarkdownLoader)

    const txt = getLoader({
      fileType: "txt",
      documentId: "doc1",
      markdown: "plain text",
    })
    expect(txt).toBeInstanceOf(MarkdownLoader)
  })
})

describe("isSupportedFileType", () => {
  it("accepts known fileTypes", () => {
    expect(isSupportedFileType("pdf")).toBe(true)
    expect(isSupportedFileType("doc")).toBe(true)
    expect(isSupportedFileType("docx")).toBe(true)
    expect(isSupportedFileType("md")).toBe(true)
    expect(isSupportedFileType("txt")).toBe(true)
  })
})
