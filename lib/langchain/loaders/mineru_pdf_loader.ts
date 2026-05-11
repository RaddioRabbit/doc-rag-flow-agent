import { BaseDocumentLoader } from "@langchain/core/document_loaders/base"
import { Document } from "@langchain/core/documents"

import { chunkMarkdown } from "@/lib/api/chunker"

import type { LoaderMetadata } from "./markdown_loader"

export interface MineruPdfLoaderOptions {
  documentId: string
  /**
   * Markdown produced by MinerU. If table-image references have already been
   * injected (legacy `injectTableImageReferences`), pass the augmented version
   * so chunks correctly carry `imageUrls` for downstream image recovery.
   */
  markdown: string
  /**
   * Maps relative image paths (e.g. `images/x.png`) to public URLs. Reuse
   * `getPublicImageUrl(documentId, rel)` from `lib/api/documents`.
   */
  imageUrlMapper?: (relativePath: string) => string
}

/**
 * PDF post-MinerU loader: takes markdown + image-URL mapper and emits
 * `Document<LoaderMetadata>[]` via the shared chunker.
 *
 * The MinerU REST polling, ZIP extraction, image copy, and content_list
 * scanning live in `parseDocument` (and the new `runIngestPipeline`). This
 * loader is the deterministic markdown→chunks step that mirrors the legacy
 * `chunkMarkdown(markdownWithImages, mapper)` call inside
 * `lib/api/parser.ts:saveMarkdownAndEmbed`.
 *
 * Vision chunks and the term-summary chunk are NOT generated here — those
 * are pipeline-level augmentations applied uniformly across loaders.
 */
export class MineruPdfLoader extends BaseDocumentLoader {
  constructor(private readonly options: MineruPdfLoaderOptions) {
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
