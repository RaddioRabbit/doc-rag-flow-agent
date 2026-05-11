import { BaseDocumentLoader } from "@langchain/core/document_loaders/base"

import type { DocumentRecord } from "@/lib/api/types"

import { DocxLoader, type DocxLoaderOptions } from "./docx_loader"
import { MarkdownLoader, type MarkdownLoaderOptions } from "./markdown_loader"
import {
  MineruPdfLoader,
  type MineruPdfLoaderOptions,
} from "./mineru_pdf_loader"

export type {
  LoaderMetadata,
  MarkdownLoaderOptions,
} from "./markdown_loader"
export type { DocxLoaderOptions } from "./docx_loader"
export type { MineruPdfLoaderOptions } from "./mineru_pdf_loader"
export { MarkdownLoader, DocxLoader, MineruPdfLoader }

export type LoaderInput =
  | ({ fileType: "pdf" } & MineruPdfLoaderOptions)
  | ({ fileType: "doc" | "docx" } & DocxLoaderOptions)
  | ({ fileType: "md" | "txt" } & MarkdownLoaderOptions)

/**
 * Dispatch table for the ingest pipeline. Mirrors the fileType branches in
 * `lib/api/parser.ts:parseDocument` 1:1:
 *
 * - `pdf`  → `MineruPdfLoader` (assumes MinerU has already produced markdown)
 * - `doc`/`docx` → `DocxLoader`  (mammoth → markdown → chunks)
 * - `md`/`txt`   → `MarkdownLoader` (direct chunking)
 *
 * The caller is responsible for the upstream parsing step (running MinerU for
 * PDFs, reading the file buffer, etc.) and for the downstream
 * embed+upsert step. This factory only returns the right
 * `BaseDocumentLoader` for the format.
 */
export function getLoader(input: LoaderInput): BaseDocumentLoader {
  switch (input.fileType) {
    case "pdf":
      return new MineruPdfLoader(input)
    case "doc":
    case "docx":
      return new DocxLoader(input)
    case "md":
    case "txt":
      return new MarkdownLoader(input)
    default: {
      const exhaustive: never = input
      throw new Error(
        `[loaders] unsupported fileType: ${(exhaustive as { fileType: string }).fileType}`
      )
    }
  }
}

/** Convenience guard so callers can narrow `DocumentRecord["fileType"]`. */
export function isSupportedFileType(
  fileType: DocumentRecord["fileType"]
): fileType is LoaderInput["fileType"] {
  return (
    fileType === "pdf" ||
    fileType === "doc" ||
    fileType === "docx" ||
    fileType === "md" ||
    fileType === "txt"
  )
}
