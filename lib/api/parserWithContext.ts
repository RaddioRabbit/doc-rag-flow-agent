/**
 * Enhanced parser with context extraction capabilities
 * Extends the original parser.ts with context-aware processing
 */

import { ContextExtractor } from "../context/extractor"
import {
  getDefaultContextConfig,
  validateContextConfig,
} from "../context/config"
import type {
  ContextConfig,
  ContentItem,
  ContextExtractionResult,
  EnhancedPineconeMetadata,
} from "../context/types"
import { ImageProcessor, TableProcessor } from "../processors"
import { saveMarkdownAndEmbed as originalSaveMarkdownAndEmbed } from "./parser"
import { getDocumentPath, getPublicImageUrl } from "./documents"
import { readFile } from "fs/promises"
import { chunkMarkdown } from "./chunker"
import { embedTexts } from "./embedding"
import { upsertVectors, deleteVectorsByDocumentId } from "./pinecone"
import type { Chunk } from "./types"
import { join, parse } from "path"
import { downloadFile, getParsedImagePath } from "@/lib/supabase/storage"
import { extractPrimaryDocumentReference } from "@/lib/document-references"

/**
 * Extract a real figure reference like "图4.0.1" or "表3.2.4" from a list of
 * candidate strings. Returns the FIRST recognizable reference, normalized
 * (whitespace stripped). Falls back to undefined so callers can try the next
 * candidate source (context text, surrounding paragraphs, etc).
 */
function pickFigureRef(
  candidates: (string | string[] | undefined)[]
): string | undefined {
  for (const c of candidates) {
    if (!c) continue
    const texts = Array.isArray(c) ? c : [c]
    for (const t of texts) {
      if (!t) continue
      const ref = extractPrimaryDocumentReference(t)
      if (ref) return ref
    }
  }
  return undefined
}

/**
 * Enhanced document processing with context extraction
 */
export async function saveMarkdownAndEmbedWithContext(
  documentId: string,
  markdown: string,
  extractDir?: string,
  contentList?: ContentItem[],
  config?: Partial<ContextConfig>
): Promise<void> {
  // Clear old vectors before re-embedding
  try {
    await deleteVectorsByDocumentId(documentId)
    console.log(
      `[saveMarkdownAndEmbedWithContext] Cleared old vectors for ${documentId}`
    )
  } catch (err) {
    console.error(
      `[saveMarkdownAndEmbedWithContext] Failed to delete old vectors for ${documentId}:`,
      err
    )
  }

  // Configure context extractor
  const contextConfig = { ...getDefaultContextConfig(), ...(config || {}) }

  try {
    validateContextConfig(contextConfig)
  } catch (error) {
    console.error("[ContextExtractor] Invalid configuration:", error)
    // Fallback to original processing
    return originalSaveMarkdownAndEmbed(documentId, markdown, extractDir)
  }

  const contextExtractor = new ContextExtractor(contextConfig)

  // Parse content list if available
  let enhancedContentSource: ContentItem[] | undefined
  if (contentList && contentList.length > 0) {
    enhancedContentSource = contentList
    contextExtractor.setContentSource(contentList, "minerU")
  }

  // Prepare image base directory (legacy local path)
  const baseDir = getDocumentPath(documentId)
  const imagesDir = join(baseDir, "images")

  // Inject image references if extractDir is provided
  const markdownWithImages = extractDir
    ? await injectTableImageReferencesWithContext(
        markdown,
        extractDir,
        baseDir,
        documentId
      )
    : markdown

  // Generate chunks with standard chunker - map relative paths to Supabase public URLs
  const chunks = chunkMarkdown(markdownWithImages, (relPath: string) => {
    try {
      // Check if this is already a public URL
      if (relPath.startsWith("http")) return relPath

      // Ensure path is relative to document
      const normalizedPath = relPath.replace(/^\/+/, "")
      return getPublicImageUrl(documentId, normalizedPath)
    } catch (err) {
      console.warn(
        `[saveMarkdownAndEmbedWithContext] Failed to map image path: ${relPath}`,
        err
      )
      return relPath
    }
  })

  console.log(
    `[saveMarkdownAndEmbedWithContext] Generated ${chunks.length} chunks`
  )

  // Extract table image URLs
  const tableImageUrls: string[] = []
  if (extractDir) {
    const found = await extractTableImageUrls(extractDir, documentId)
    tableImageUrls.push(...found)
    console.log(
      `[saveMarkdownAndEmbedWithContext] Found ${tableImageUrls.length} table images`
    )
  }

  // Process multimodal content if content list is available
  const multimodalChunks: EnhancedPineconeMetadata[] = []
  let enhancedMetadata: EnhancedPineconeMetadata | undefined

  const findRelatedChunksLocal = (
    chunks: Chunk[],
    currentIndex: number
  ): number[] => {
    const windowSize = 3
    const related: number[] = []
    const start = Math.max(0, currentIndex - windowSize)
    const end = Math.min(chunks.length, currentIndex + windowSize + 1)
    for (let i = start; i < end; i++) {
      if (i !== currentIndex) {
        related.push(i)
      }
    }
    return related
  }

  if (contentList && contentList.length > 0) {
    console.log(
      "[saveMarkdownAndEmbedWithContext] Processing multimodal content..."
    )

    // Initialize processors
    const imageProcessor = new ImageProcessor(documentId, imagesDir)
    const tableProcessor = new TableProcessor(contextConfig)

    // Process each content item
    for (let i = 0; i < contentList.length; i++) {
      const item = contentList[i]
      const currentItemInfo = { currentPage: item.pageIndex, currentIndex: i }

      // Extract context for this item
      const contextResult = contextExtractor.extractContext(
        contentList,
        currentItemInfo,
        "minerU"
      )

      console.log(
        `[saveMarkdownAndEmbedWithContext] Item ${i} (${item.type}) - Context: ${contextResult.context.substring(
          0,
          100
        )}...`
      )

      if (contextResult.source.type === "error") {
        console.warn(
          `[saveMarkdownAndEmbedWithContext] Context extraction failed for item ${i}`
        )
        continue
      }

      // Process based on content type
      try {
        if (item.type === "image" && item.imgPath) {
          const imageResult = await imageProcessor.processImageFile(
            item.imgPath,
            contextResult.context
          )
          if (imageResult) {
            const embedding = await imageProcessor.generateEmbedding(
              imageResult.description
            )
            if (embedding) {
              const publicImageUrl = getPublicImageUrl(documentId, item.imgPath)
              enhancedMetadata = {
                id: `${documentId}_image_${i}_${Date.now()}`,
                values: embedding,
                metadata: {
                  documentId,
                  chunkIndex: chunks.length + multimodalChunks.length,
                  text: imageResult.description,
                  headings: [],
                  imageUrls: [publicImageUrl],
                  imageCaptions: (() => {
                    const ref = pickFigureRef([
                      item.imageCaption,
                      contextResult.context,
                    ])
                    return ref ? [ref] : undefined
                  })(),
                  isMultimodalEnhanced: true,
                  entityName: imageResult.entityInfo.name,
                  contentType: "image",
                  hasContext: true,
                  contextSource: `Page ${item.pageIndex}`,
                  contextWindow: contextConfig.contextWindow,
                  relatedChunkIndices: findRelatedChunksLocal(chunks, i),
                  metadataTimestamp: Date.now(),
                },
              } as EnhancedPineconeMetadata

              multimodalChunks.push(enhancedMetadata)
            }
          }
        } else if (
          item.type === "table" &&
          (item.tableBody || tableImageUrls.length > 0)
        ) {
          const tableImgPath = tableImageUrls.find((url) => {
            const parsed = parse(url)
            const itemName = parse(item.imgPath || "").name
            return (
              parsed.name.includes(itemName) || itemName.includes(parsed.name)
            )
          })

          const resolvedTableImgUrl = tableImgPath
            ? getPublicImageUrl(documentId, parse(tableImgPath).base)
            : undefined

          const tableResult = await tableProcessor.generateDescription({
            tableBody: item.tableBody || "",
            tableCaption: item.tableCaption || [],
            tableFootnote: [],
            tableImagePath: resolvedTableImgUrl,
            surroundingContext: contextResult.context,
          })

          const embedding = await tableProcessor.generateEmbedding(
            tableResult.description
          )
          if (embedding) {
            enhancedMetadata = {
              id: `${documentId}_table_${i}_${Date.now()}`,
              values: embedding,
              metadata: {
                documentId,
                chunkIndex: chunks.length + multimodalChunks.length,
                text: tableResult.description,
                headings: [],
                imageUrls: resolvedTableImgUrl ? [resolvedTableImgUrl] : [],
                imageCaptions: (() => {
                  if (!resolvedTableImgUrl) return undefined
                  const ref = pickFigureRef([
                    item.tableCaption,
                    contextResult.context,
                  ])
                  return ref ? [ref] : undefined
                })(),
                isMultimodalEnhanced: true,
                entityName: tableResult.entityInfo.name,
                contentType: "table",
                hasContext: true,
                contextSource: `Page ${item.pageIndex}`,
                contextWindow: contextConfig.contextWindow,
                relatedChunkIndices: findRelatedChunksLocal(chunks, i),
                metadataTimestamp: Date.now(),
              },
            } as EnhancedPineconeMetadata

            multimodalChunks.push(enhancedMetadata)
          }
        }
      } catch (error) {
        console.error(
          `[saveMarkdownAndEmbedWithContext] Error processing ${item.type} item ${i}:`,
          error
        )
      }
    }

    console.log(
      `[saveMarkdownAndEmbedWithContext] Created ${multimodalChunks.length} multimodal chunks`
    )
  }

  // Generate embeddings for all chunks
  const allChunks: EnhancedPineconeMetadata[] = []

  if (chunks.length > 0) {
    const texts = chunks.map((c) => c.text)
    const embeddings = await embedTexts(texts)

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]
      const embedding = embeddings[i]

      // Extract context for this chunk if content source available
      let chunkHasContext = false
      let contextSource = ""
      let relatedChunkIndices: number[] = []

      if (enhancedContentSource && enhancedContentSource.length > 0) {
        // Find the corresponding content item for this chunk
        const correspondingItemIndex = findCorrespondingContentItem(
          chunk,
          enhancedContentSource
        )
        if (correspondingItemIndex !== -1) {
          const contextResult = contextExtractor.extractContent(
            enhancedContentSource,
            { currentIndex: correspondingItemIndex }
          )

          if (contextResult.source.type !== "error") {
            chunkHasContext = true
            contextSource = `${enhancedContentSource[correspondingItemIndex].type} on page ${
              enhancedContentSource[correspondingItemIndex].pageIndex
            }`
            relatedChunkIndices = findRelatedChunksLocal(chunks, i)
          }
        }
      }

      const enhancedChunk: EnhancedPineconeMetadata = {
        id: `${documentId}_${i}`,
        values: embedding,
        metadata: {
          documentId,
          chunkIndex: i,
          text: chunk.text,
          headings: chunk.headings,
          imageUrls: chunk.imageUrls,
          imageCaptions: chunk.imageCaptions,
          pageNumber: chunk.pageNumber,
          hasContext: chunkHasContext,
          contextSource: chunkHasContext ? contextSource : undefined,
          contextWindow: chunkHasContext
            ? contextConfig.contextWindow
            : undefined,
          relatedChunkIndices: chunkHasContext
            ? relatedChunkIndices
            : undefined,
          isMultimodalEnhanced: false,
          metadataTimestamp: Date.now(),
          ...(chunk as any).metadata, // Preserve any existing metadata
        } as EnhancedPineconeMetadata["metadata"],
      }

      allChunks.push(enhancedChunk)
    }
  }

  // Combine all chunks
  const finalChunks = [...allChunks, ...multimodalChunks]

  if (finalChunks.length > 0) {
    console.log(
      `[saveMarkdownAndEmbedWithContext] Upserting ${finalChunks.length} vectors to Pinecone`
    )
    try {
      await upsertVectors(finalChunks)
      console.log(
        `[saveMarkdownAndEmbedWithContext] Successfully stored ${finalChunks.length} vectors`
      )
    } catch (error) {
      console.error(
        "[saveMarkdownAndEmbedWithContext] Error upserting vectors:",
        error
      )
      throw error
    }
  } else {
    console.warn("[saveMarkdownAndEmbedWithContext] No chunks to store")
  }

  // Store analysis metadata
  try {
    await saveProcessingMetadata(documentId, {
      chunkCount: allChunks.length,
      multimodalChunks: multimodalChunks.length,
      config: contextConfig,
    })
  } catch (error) {
    console.error(
      "[saveMarkdownAndEmbedWithContext] Error saving metadata:",
      error
    )
  }

  console.log(
    `[saveMarkdownAndEmbedWithContext] Completed processing document ${documentId}`
  )
}

/**
 * Enhanced metadata storage
 */
async function saveProcessingMetadata(documentId: string, metadata: any) {
  try {
    const baseDir = getDocumentPath(documentId)
    const metadataPath = join(baseDir, "processing-metadata.json")
    await writeFile(
      metadataPath,
      JSON.stringify(
        {
          ...metadata,
          processedAt: new Date().toISOString(),
          hasContextFeature: true,
          version: "1.0.0",
        },
        null,
        2
      ),
      "utf-8"
    )
    console.log(`[saveProcessingMetadata] Metadata saved for ${documentId}`)
  } catch (error) {
    console.error(
      `[saveProcessingMetadata] Error saving metadata for ${documentId}:`,
      error
    )
  }
}

/**
 * Enhanced injectTableImageReferences with context support
 */
async function injectTableImageReferencesWithContext(
  markdown: string,
  extractDir: string,
  baseDir: string,
  documentId: string
): Promise<string> {
  // Reuse the original implementation's content list discovery logic
  async function findContentList(
    dir: string
  ): Promise<{ path: string; isV2: boolean } | null> {
    const { readdir, stat } = await import("fs/promises")
    const { join } = await import("path")

    const entries = await readdir(dir)

    let fallback: { path: string; isV2: boolean } | null = null
    for (const entry of entries) {
      const lower = entry.toLowerCase()
      if (lower.includes("content_list") && lower.endsWith(".json")) {
        const full = join(dir, entry)
        const s = await stat(full)
        if (s.isFile()) {
          const isV2 = lower.includes("_v2")
          if (isV2) {
            return { path: full, isV2: true }
          }
          if (!fallback) {
            fallback = { path: full, isV2: false }
          }
        }
      }
    }
    return fallback
  }

  function parseContentList(content: string): {
    imagePaths: string[]
    tableData: any[]
  } {
    const data = JSON.parse(content)
    const imagePaths: string[] = []
    const tableData: any[] = []

    function extractFromList(list: any[]) {
      for (const item of list) {
        if (Array.isArray(item)) {
          extractFromList(item)
        } else if (item?.type === "table") {
          const imgPath =
            item.image_source?.path ??
            item.content?.image_source?.path ??
            item.img_path
          if (imgPath) {
            imagePaths.push(imgPath)
            tableData.push({
              imagePath: imgPath,
              caption: item.table_caption || [],
              body: item.table_body || "",
            })
          }
        }
      }
    }

    const list = Array.isArray(data) ? data : data.content_list || []
    extractFromList(list)

    return { imagePaths, tableData }
  }

  let contentListResult = await findContentList(extractDir)

  if (!contentListResult) {
    const entries = await (await import("fs/promises")).readdir(extractDir)
    for (const entry of entries) {
      const full = join(extractDir, entry)
      const s = await (await import("fs/promises")).stat(full)
      if (s.isDirectory()) {
        const nested = await findContentList(full)
        if (nested) {
          contentListResult = nested
          break
        }
      }
    }
  }

  if (!contentListResult) {
    return markdown
  }

  const content = await readFile(contentListResult.path, "utf-8")
  const { imagePaths } = parseContentList(content)

  if (imagePaths.length === 0) {
    return markdown
  }

  // Copy table images to public directory for accessibility (legacy local copy)
  const publicImagesDir = join(baseDir, "images")
  await ensureDirectory(publicImagesDir)

  for (const imgPath of imagePaths) {
    try {
      const srcPath = join(extractDir, imgPath)
      const destPath = join(publicImagesDir, parse(imgPath).base)
      await (await import("fs/promises")).copyFile(srcPath, destPath)
    } catch (error) {
      console.warn(
        `[injectTableImageReferencesWithContext] Failed to copy image: ${imgPath}`,
        error
      )
    }
  }

  // Inject image tags after tables using Supabase public URLs
  const imgIterator = imagePaths[Symbol.iterator]()
  return markdown.replace(/<\/table>/g, () => {
    const next = imgIterator.next()
    if (!next.done) {
      const filename = parse(next.value).base
      return `</table>\n<img src="${getPublicImageUrl(documentId, filename)}">`
    }
    return "</table>"
  })
}

/**
 * Extract table image URLs with improved path handling
 */
async function extractTableImageUrls(
  extractDir: string,
  documentId: string
): Promise<string[]> {
  const { readdir, stat, readFile } = await import("fs/promises")
  const { join, parse } = await import("path")

  const urls: string[] = []

  try {
    async function findContentList(
      dir: string
    ): Promise<{ path: string; isV2: boolean } | null> {
      const entries = await readdir(dir)
      let fallback: { path: string; isV2: boolean } | null = null
      for (const entry of entries) {
        const lower = entry.toLowerCase()
        if (lower.includes("content_list") && lower.endsWith(".json")) {
          const full = join(dir, entry)
          const s = await stat(full)
          if (s.isFile()) {
            const isV2 = lower.includes("_v2")
            if (isV2) {
              return { path: full, isV2: true }
            }
            if (!fallback) {
              fallback = { path: full, isV2: false }
            }
          }
        }
      }
      return fallback
    }

    function extractTablesFromList(list: any[]) {
      for (const item of list) {
        if (Array.isArray(item)) {
          extractTablesFromList(item)
        } else if (item?.type === "table") {
          const imgPath =
            item.image_source?.path ??
            item.content?.image_source?.path ??
            item.img_path
          if (imgPath) {
            urls.push(imgPath)
          }
        }
      }
    }

    let contentListResult = await findContentList(extractDir)
    let isV2 = contentListResult?.isV2 ?? false

    if (!contentListResult) {
      const entries = await readdir(extractDir)
      for (const entry of entries) {
        const full = join(extractDir, entry)
        const s = await stat(full)
        if (s.isDirectory()) {
          const nested = await findContentList(full)
          if (nested) {
            contentListResult = nested
            isV2 = nested.isV2
            break
          }
        }
      }
    }

    if (!contentListResult) {
      return urls
    }

    const raw = await readFile(contentListResult.path, "utf-8")
    const data = JSON.parse(raw)

    if (isV2 || (data && Array.isArray(data.content_list))) {
      const list = Array.isArray(data) ? data : data.content_list
      extractTablesFromList(list)
    } else if (Array.isArray(data)) {
      extractTablesFromList(data)
    }
  } catch (err) {
    console.error("[extractTableImageUrlsWithContext] Error:", err)
  }

  return Array.from(new Set(urls))
}

/**
 * Find corresponding content item index for a chunk
 */
function findCorrespondingContentItem(
  chunk: Chunk,
  contentList: ContentItem[]
): number {
  // Simple heuristic: find content item with matching text or closest position
  const chunkText = chunk.text.substring(0, 100).toLowerCase()

  for (let i = 0; i < contentList.length; i++) {
    const item = contentList[i]
    if (item.type === "text" && item.text) {
      const itemText = item.text.substring(0, 100).toLowerCase()
      if (chunkText.includes(itemText) || itemText.includes(chunkText)) {
        return i
      }
    }
  }

  // Fallback: return -1 if no match found
  return -1
}

/**
 * Find related chunk indices
 */
function findRelatedChunks(chunks: Chunk[], currentIndex: number): number[] {
  // Create a window of +/- 3 chunks
  const windowSize = 3
  const related: number[] = []

  const start = Math.max(0, currentIndex - windowSize)
  const end = Math.min(chunks.length, currentIndex + windowSize + 1)

  for (let i = start; i < end; i++) {
    if (i !== currentIndex) {
      related.push(i)
    }
  }

  return related
}

/**
 * Ensure directory exists
 */
async function ensureDirectory(dir: string): Promise<void> {
  const { mkdir } = await import("fs/promises")
  await mkdir(dir, { recursive: true })
}

/**
 * Write file utility
 */
async function writeFile(
  path: string,
  data: string,
  encoding?: BufferEncoding
): Promise<void> {
  const { writeFile: fsWriteFile } = await import("fs/promises")
  return fsWriteFile(path, data, encoding)
}
