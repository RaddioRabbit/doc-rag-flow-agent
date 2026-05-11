import { BaseDocumentLoader } from "@langchain/core/document_loaders/base"
import { Document } from "@langchain/core/documents"

import { chunkMarkdown } from "@/lib/api/chunker"
import type { PineconeMetadata } from "@/lib/api/types"

export type LoaderMetadata = Omit<
  PineconeMetadata,
  "chunkIndex" | "imageUrls"
> & {
  chunkIndex: number
  imageUrls: string[]
}

export interface MarkdownLoaderOptions {
  documentId: string
  markdown: string
  /**
   * Optional mapper for relative image paths embedded in markdown
   * (e.g. `images/foo.png` → public URL). When omitted, paths pass through.
   */
  imageUrlMapper?: (relativePath: string) => string
}

/**
 * Wraps `chunkMarkdown` so MD/TXT inputs match the LangChain loader contract.
 *
 * Output: one `Document` per chunk. `pageContent` is the chunk text;
 * `metadata` matches the legacy `PineconeMetadata` shape minus the final
 * chunkIndex (assigned by the ingest pipeline once vision/term-summary
 * chunks are merged in).
 */
export class MarkdownLoader extends BaseDocumentLoader {
  constructor(private readonly options: MarkdownLoaderOptions) {
    super()
  }

  async load(): Promise<Document<LoaderMetadata>[]> {
    const { documentId, markdown, imageUrlMapper } = this.options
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
