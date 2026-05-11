import { BaseDocumentLoader } from "@langchain/core/document_loaders/base"
import { Document } from "@langchain/core/documents"
import mammoth from "mammoth"

import { chunkMarkdown } from "@/lib/api/chunker"

import type { LoaderMetadata } from "./markdown_loader"

const defaultMammothParser = mammoth as unknown as {
  convertToMarkdown: (input: { buffer: Buffer }) => Promise<{ value: string }>
}

export type MammothConvert = (input: {
  buffer: Buffer
}) => Promise<{ value: string }>

export interface DocxLoaderOptions {
  documentId: string
  /** Raw .doc / .docx bytes. */
  buffer: Buffer
  /** Optional mapper for relative image paths embedded by mammoth. */
  imageUrlMapper?: (relativePath: string) => string
  /** Injectable for tests. Defaults to `mammoth.convertToMarkdown`. */
  convertToMarkdown?: MammothConvert
}

/**
 * DOC / DOCX → markdown via `mammoth`, then through the shared chunker.
 *
 * Mirrors the legacy branch in `lib/api/parser.ts:281-298`. The raw markdown
 * from mammoth is exposed via `getMarkdown()` for callers that need to
 * persist `full.md` to Supabase (the ingest pipeline does this).
 */
export class DocxLoader extends BaseDocumentLoader {
  private cachedMarkdown: string | null = null
  private readonly convert: MammothConvert

  constructor(private readonly options: DocxLoaderOptions) {
    super()
    this.convert =
      options.convertToMarkdown ??
      defaultMammothParser.convertToMarkdown.bind(defaultMammothParser)
  }

  async getMarkdown(): Promise<string> {
    if (this.cachedMarkdown !== null) return this.cachedMarkdown
    const result = await this.convert({ buffer: this.options.buffer })
    this.cachedMarkdown = result.value
    return result.value
  }

  async load(): Promise<Document<LoaderMetadata>[]> {
    const { documentId, imageUrlMapper } = this.options
    const markdown = await this.getMarkdown()
    const chunks = chunkMarkdown(markdown, imageUrlMapper)

    return chunks.map((chunk, index) => {
      const metadata: LoaderMetadata = {
        documentId,
        chunkIndex: index,
        text: chunk.text,
        headings: chunk.headings,
        imageUrls: chunk.imageUrls,
        imageCaptions: chunk.imageCaptions,
        pageNumber: chunk.pageNumber,
      }
      return new Document<LoaderMetadata>({
        pageContent: chunk.text,
        metadata,
      })
    })
  }
}
