import {
  readFile,
  writeFile,
  mkdir,
  readdir,
  stat,
  copyFile,
  rm,
} from "fs/promises"
import {
  getDocumentPath,
  getDocument as getDoc,
  updateDocumentStatus,
  getPublicImageUrl,
  loadDocumentFromDb,
  loadDocumentStoragePaths,
} from "./documents"
import {
  createMinerUBatchUpload,
  getMinerUBatchStatus,
  uploadFileToMinerU,
} from "./mineru"
import { chunkMarkdown } from "./chunker"
import { embedTexts } from "./embedding"
import { upsertVectors, deleteVectorsByDocumentId } from "./pinecone"
import { describeTableImage } from "./vision"
import type { Chunk, DocumentStatus } from "./types"
import {
  injectResolvedTableImageReferences,
  type ResolvedTableImage,
} from "./table-image-references"
import mammoth from "mammoth"
import AdmZip from "adm-zip"
import path from "path"
import {
  extractPrimaryDocumentReference,
  getDocumentReferenceBase,
} from "@/lib/document-references"
import {
  uploadFile,
  downloadFile,
  getParsedFilePath,
  getParsedImagePath,
  getStoragePath,
} from "@/lib/supabase/storage"
import { env } from "@/lib/env"
import { MarkdownLoader, MineruPdfLoader } from "@/lib/langchain/loaders"
import { runIngestPipeline } from "@/lib/langchain/pipelines/ingest"

// In-memory polling guard to avoid duplicate polls per document
const pollingDocuments = new Set<string>()
const processingDoneDocuments = new Set<string>()
const VISION_BUSY_PLACEHOLDER = "[图片内容因服务繁忙暂无法识别]"
const mammothParser = mammoth as unknown as {
  convertToMarkdown(input: { buffer: Buffer }): Promise<{ value: string }>
}

export { getDoc as getDocument }

interface TableImageEntry {
  path: string
  caption?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function isUsableImagePath(candidate: unknown): candidate is string {
  if (typeof candidate !== "string") return false
  const trimmed = candidate.trim()
  if (!trimmed || trimmed.endsWith("/")) return false
  return Boolean(path.extname(trimmed))
}

function collectTextFragments(value: unknown): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : []
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => collectTextFragments(item))
  }

  const record = asRecord(value)
  if (!record) return []

  const preferredKeys = [
    "text",
    "content",
    "caption",
    "value",
    "raw_text",
    "html",
  ]

  const preferredValues = preferredKeys.flatMap((key) =>
    key in record ? collectTextFragments(record[key]) : []
  )
  if (preferredValues.length > 0) return preferredValues

  return Object.values(record).flatMap((item) => collectTextFragments(item))
}

function getTableImagePathFromItem(
  item: Record<string, unknown>
): string | null {
  const imageSource = asRecord(item.image_source)
  const content = asRecord(item.content)
  const contentImageSource = asRecord(content?.image_source)
  const candidates = [
    imageSource?.path,
    contentImageSource?.path,
    item.table_img_path,
    content?.table_img_path,
    item.img_path,
  ]

  for (const candidate of candidates) {
    if (isUsableImagePath(candidate)) return candidate
  }

  return null
}

function getTableImageCaptionFromItem(
  item: Record<string, unknown>
): string | undefined {
  const content = asRecord(item.content)
  const candidates = [
    item.table_caption,
    content?.table_caption,
    item.tableCaption,
    content?.tableCaption,
  ]

  for (const candidate of candidates) {
    const texts = collectTextFragments(candidate)
    const joined = texts
      .map((value) => value.trim())
      .filter(Boolean)
      .join(" ")
    if (!joined) continue

    return extractPrimaryDocumentReference(joined) ?? joined
  }

  return undefined
}

export function extractTableImageEntries(data: unknown): TableImageEntry[] {
  const entries: TableImageEntry[] = []
  const entryByPath = new Map<string, TableImageEntry>()
  let previousReferenceBase: string | undefined
  let previousItemWasTable = false

  function walk(list: unknown[]) {
    for (const item of list) {
      if (Array.isArray(item)) {
        walk(item)
        continue
      }

      const record = asRecord(item)
      if (record?.type !== "table") {
        previousReferenceBase = undefined
        previousItemWasTable = false
        continue
      }

      const imagePath = getTableImagePathFromItem(record)
      if (!imagePath) {
        previousReferenceBase = undefined
        previousItemWasTable = false
        continue
      }

      let caption = getTableImageCaptionFromItem(record)
      if (!caption && previousItemWasTable && previousReferenceBase) {
        caption = `${previousReferenceBase}（续）`
      }

      const existing = entryByPath.get(imagePath)
      if (existing) {
        if (!existing.caption && caption) {
          existing.caption = caption
        }
      } else {
        const entry = {
          path: imagePath,
          caption,
        }
        entries.push(entry)
        entryByPath.set(imagePath, entry)
      }

      const resolvedCaption = existing?.caption ?? caption
      const currentReference = resolvedCaption
        ? extractPrimaryDocumentReference(resolvedCaption)
        : undefined
      previousReferenceBase = currentReference
        ? getDocumentReferenceBase(currentReference)
        : undefined
      previousItemWasTable = true
    }
  }

  const contentList = asRecord(data)?.content_list
  const list = Array.isArray(data)
    ? data
    : Array.isArray(contentList)
      ? contentList
      : null
  if (list) {
    walk(list)
  }

  return entries
}
export async function parseDocument(
  documentId: string
): Promise<{ success: boolean; taskId?: string; status: string }> {
  const doc = getDoc(documentId)
  if (!doc) {
    throw new Error("Document not found")
  }

  if (doc.fileType === "pdf") {
    try {
      const storagePath =
        doc.storagePath ||
        (await loadDocumentStoragePaths(documentId))?.storagePath
      if (!storagePath) {
        throw new Error("Original file not found in storage")
      }

      // Reuse existing batch if one exists and is not terminal
      let batchId: string | undefined = doc.mineruTaskId ?? undefined
      if (batchId) {
        try {
          const existingStatus = await getMinerUBatchStatus(batchId)
          if (existingStatus.code === 0) {
            const existingResult = pickBatchResult(
              existingStatus.data?.extract_result,
              documentId
            )
            const existingState = existingResult?.state
            if (
              existingState !== "done" &&
              existingState !== "failed"
            ) {
              if (!pollingDocuments.has(documentId)) {
                pollingDocuments.add(documentId)
                pollMinerU(documentId, batchId).catch(console.error)
              }
              return {
                success: true,
                taskId: batchId,
                status: mapMinerUStateToStatus(existingState),
              }
            }
          }
        } catch {
          // If status check fails, fall through to create a new batch
        }
      }

      // Download original file from Supabase to buffer, then upload to MinerU
      const fileBuffer = await downloadFile(storagePath)

      const uploadRes = await createMinerUBatchUpload(doc.fileName, documentId)
      batchId = uploadRes.data?.batch_id
      const uploadUrl = uploadRes.data?.file_urls?.[0]

      if (uploadRes.code !== 0 || !batchId || !uploadUrl) {
        throw new Error(uploadRes.msg || "Failed to create MinerU upload task")
      }

      await uploadFileToMinerU(uploadUrl, fileBuffer)
      updateDocumentStatus(documentId, "parsing", { mineruTaskId: batchId })

      if (!pollingDocuments.has(documentId)) {
        pollingDocuments.add(documentId)
        // Fire-and-forget background poll
        pollMinerU(documentId, batchId).catch(console.error)
      }

      return { success: true, taskId: batchId, status: "pending" }
    } catch (err: unknown) {
      console.error("[parseDocument] pdf error:", err)
      updateDocumentStatus(documentId, "failed", {
        errorMessage: getErrorMessage(err, "Parse failed"),
      })
      throw err
    }
  }

  updateDocumentStatus(documentId, "parsing")

  // For non-PDF, parse synchronously but run in background to avoid blocking the HTTP response
  ;(async () => {
    const extractDir = getDocumentPath(documentId)
    try {
      const storagePath =
        doc.storagePath ||
        (await loadDocumentStoragePaths(documentId))?.storagePath
      if (!storagePath) {
        throw new Error("Original file not found in storage")
      }

      const fileBuffer = await downloadFile(storagePath)
      let markdown = ""

      if (doc.fileType === "doc" || doc.fileType === "docx") {
        const result = await mammothParser.convertToMarkdown({
          buffer: fileBuffer,
        })
        markdown = result.value
      } else {
        // md or txt
        markdown = fileBuffer.toString("utf-8")
      }

      // Upload parsed markdown to Supabase
      await uploadFile(
        getParsedFilePath(documentId, "full.md"),
        Buffer.from(markdown, "utf-8"),
        "text/markdown"
      )

      await saveMarkdownAndEmbed(documentId, markdown)
      updateDocumentStatus(documentId, "ready", {
        parsedPath: getStoragePath(documentId, "parsed"),
      })
    } catch (err: unknown) {
      console.error("[parseDocument] error:", err)
      updateDocumentStatus(documentId, "failed", {
        errorMessage: getErrorMessage(err, "Parse failed"),
      })
    } finally {
      // Cleanup local temp directory if any
      await cleanupLocalDir(extractDir)
    }
  })()

  return { success: true, status: "parsing" }
}

function getPollIntervalMs(attempt: number): number {
  if (attempt < 30) return env.MINERU_POLL_INTERVAL_MS
  if (attempt < 100) return 10000
  return 30000
}

function mapMinerUStateToStatus(
  state: string | undefined
): DocumentStatus {
  switch (state) {
    case "failed":
      return "failed"
    case "done":
      return "ready"
    default:
      return "parsing"
  }
}

async function pollMinerU(documentId: string, batchId: string) {
  const maxAttempts = env.MINERU_MAX_POLL_ATTEMPTS

  try {
    for (let i = 0; i < maxAttempts; i++) {
      const intervalMs = getPollIntervalMs(i)
      await sleep(intervalMs)

      try {
        const status = await advanceMinerUOnce(documentId, batchId, {
          attemptLabel: `attempt ${i + 1}/${maxAttempts}`,
        })
        if (status === "ready" || status === "failed") {
          return
        }
      } catch (err: unknown) {
        console.error("[pollMinerU] status error:", err)
      }
    }

    updateDocumentStatus(documentId, "failed", {
      errorMessage: "MinerU polling timeout",
    })
  } finally {
    pollingDocuments.delete(documentId)
  }
}

export async function advancePdfParsingStatus(documentId: string) {
  const doc = await loadDocumentFromDb(documentId, { forceRefresh: true })
  if (!doc || doc.fileType !== "pdf" || doc.status !== "parsing" || !doc.mineruTaskId) {
    return doc
  }

  await advanceMinerUOnce(documentId, doc.mineruTaskId)
  return getDoc(documentId) ?? loadDocumentFromDb(documentId, { forceRefresh: true })
}

async function advanceMinerUOnce(
  documentId: string,
  batchId: string,
  options?: { attemptLabel?: string }
): Promise<DocumentStatus> {
  const status = await getMinerUBatchStatus(batchId)
  if (status.code !== 0) {
    updateDocumentStatus(documentId, "failed", {
      errorMessage: status.msg || "MinerU status error",
    })
    return "failed"
  }

  const result = pickBatchResult(status.data?.extract_result, documentId)
  const state = result?.state

  if (state && state !== "done" && state !== "failed") {
    const mappedStatus = mapMinerUStateToStatus(state)
    if (mappedStatus !== "failed") {
      const suffix = options?.attemptLabel ? ` (${options.attemptLabel})` : ""
      updateDocumentStatus(documentId, mappedStatus, {
        errorMessage: `MinerU state: ${state}${suffix}`,
      })
    }
    return mappedStatus
  }

  if (state === "done") {
    const zipUrl = result?.full_zip_url
    if (!zipUrl) {
      updateDocumentStatus(documentId, "failed", {
        errorMessage: "MinerU finished without a ZIP download URL",
      })
      return "failed"
    }

    if (processingDoneDocuments.has(documentId)) {
      return "parsing"
    }

    processingDoneDocuments.add(documentId)
    try {
      await downloadAndProcessZip(documentId, zipUrl)
      updateDocumentStatus(documentId, "ready", {
        parsedPath: getStoragePath(documentId, "parsed"),
        errorMessage: undefined,
      })
      return "ready"
    } catch (err: unknown) {
      console.error("[advanceMinerUOnce] processing error:", err)
      updateDocumentStatus(documentId, "failed", {
        errorMessage: getErrorMessage(err, "Parse failed"),
      })
      return "failed"
    } finally {
      processingDoneDocuments.delete(documentId)
    }
  }

  if (state === "failed") {
    updateDocumentStatus(documentId, "failed", {
      errorMessage: result?.err_msg || "MinerU processing failed",
    })
    return "failed"
  }

  updateDocumentStatus(documentId, "parsing", {
    errorMessage: "Waiting for MinerU processing result",
  })
  return "parsing"
}

function pickBatchResult(
  result:
    | Awaited<ReturnType<typeof getMinerUBatchStatus>>["data"]["extract_result"]
    | undefined,
  documentId: string
) {
  if (!result) return undefined
  if (!Array.isArray(result)) return result
  if (result.length === 0) {
    throw new Error(
      `MinerU batch result is an empty array for document ${documentId}`
    )
  }

  const doc = getDoc(documentId)
  return (
    result.find((item) => item.data_id === documentId) ??
    result.find(
      (item) =>
        doc?.fileName &&
        item.file_name?.toLowerCase() === doc.fileName.toLowerCase()
    ) ??
    result[0]
  )
}

async function downloadAndProcessZip(documentId: string, zipUrl: string) {
  const maxRetries = 3
  const retryDelays = [1000, 2000, 4000]
  let lastError: unknown

  const baseDir = getDocumentPath(documentId)
  const extractDir = `${baseDir}/extracted`

  try {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(zipUrl)
        if (res.ok) {
          const arrayBuffer = await res.arrayBuffer()
          const zip = new AdmZip(Buffer.from(arrayBuffer))

          await mkdir(extractDir, { recursive: true })
          zip.extractAllTo(extractDir, true)

          // Find full.md inside extracted folder (possibly nested inside a single folder)
          let mdPath = await findFile(extractDir, "full.md")
          if (!mdPath) {
            // Fallback: any .md file
            mdPath = await findFileByExtension(extractDir, ".md")
          }

          let markdown = ""
          if (mdPath) {
            markdown = await readFile(mdPath, "utf-8")
          }

          // Upload parsed artifacts to Supabase Storage
          await uploadParsedArtifacts(documentId, extractDir, markdown)

          // Replace relative image paths with Supabase public URLs before embedding
          const markdownWithPublicUrls = replaceImagePathsWithPublicUrls(
            documentId,
            markdown
          )

          await saveMarkdownAndEmbed(
            documentId,
            markdownWithPublicUrls,
            extractDir
          )
          return
        }

        // Non-2xx response: treat as retryable
        const errorMsg = `Failed to download ZIP: ${res.status}`
        lastError = new Error(errorMsg)
        if (attempt < maxRetries) {
          console.warn(
            `[downloadAndProcessZip] attempt ${attempt + 1} failed with ${res.status}, retrying in ${retryDelays[attempt]}ms...`
          )
          await sleep(retryDelays[attempt])
          continue
        }
      } catch (err: unknown) {
        lastError = err
        const message = getErrorMessage(err, "")
        const isRetryable =
          message.includes("ECONNRESET") ||
          message.includes("ETIMEDOUT") ||
          message.includes("ECONNREFUSED") ||
          message.includes("fetch failed")

        if (isRetryable && attempt < maxRetries) {
          console.warn(
            `[downloadAndProcessZip] attempt ${attempt + 1} failed (${message}), retrying in ${retryDelays[attempt]}ms...`
          )
          await sleep(retryDelays[attempt])
          continue
        }
        throw err
      }
    }

    throw lastError || new Error("Failed to download ZIP after retries")
  } finally {
    // Always cleanup local temp directory
    await cleanupLocalDir(extractDir)
    await cleanupLocalDir(baseDir)
  }
}

async function uploadParsedArtifacts(
  documentId: string,
  extractDir: string,
  markdown: string
) {
  // Upload full.md
  await uploadFile(
    getParsedFilePath(documentId, "full.md"),
    Buffer.from(markdown, "utf-8"),
    "text/markdown"
  )

  // Find and upload content_list.json / content_list_v2.json
  const contentListPath = await findFile(extractDir, "content_list.json")
  if (contentListPath) {
    const contentListBuffer = await readFile(contentListPath)
    await uploadFile(
      getParsedFilePath(documentId, "content_list.json"),
      contentListBuffer,
      "application/json"
    )
  }
  const contentListV2Path = await findFile(extractDir, "content_list_v2.json")
  if (contentListV2Path) {
    const contentListV2Buffer = await readFile(contentListV2Path)
    await uploadFile(
      getParsedFilePath(documentId, "content_list_v2.json"),
      contentListV2Buffer,
      "application/json"
    )
  }

  // Upload images
  const imagesDir = path.join(extractDir, "images")
  if (await pathExists(imagesDir)) {
    const files = await readdir(imagesDir)
    for (const f of files) {
      const src = path.join(imagesDir, f)
      const s = await stat(src)
      if (s.isFile()) {
        const buffer = await readFile(src)
        const ext = path.extname(f).toLowerCase()
        let contentType: string | undefined
        if (ext === ".png") contentType = "image/png"
        else if (ext === ".jpg" || ext === ".jpeg") contentType = "image/jpeg"
        else if (ext === ".gif") contentType = "image/gif"
        else if (ext === ".webp") contentType = "image/webp"
        await uploadFile(getParsedImagePath(documentId, f), buffer, contentType)
      }
    }
  }
}

function replaceImagePathsWithPublicUrls(
  documentId: string,
  markdown: string
): string {
  // Replace both markdown image syntax and HTML img tags
  return markdown
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, src) => {
      if (src.startsWith("http")) return match
      const clean = src.replace(/^\.\/images\//, "").replace(/^images\//, "")
      return `![${alt}](${getPublicImageUrl(documentId, clean)})`
    })
    .replace(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi, (match, src) => {
      if (src.startsWith("http")) return match
      const clean = src.replace(/^\.\/images\//, "").replace(/^images\//, "")
      return match.replace(src, getPublicImageUrl(documentId, clean))
    })
}

async function cleanupLocalDir(dir: string) {
  try {
    if (await pathExists(dir)) {
      await rm(dir, { recursive: true, force: true })
      console.log(`[cleanup] removed local temp dir: ${dir}`)
    }
  } catch (err) {
    console.warn(`[cleanup] failed to remove ${dir}:`, err)
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

async function findFile(dir: string, name: string): Promise<string | null> {
  const entries = await readdir(dir)
  for (const entry of entries) {
    const full = path.join(dir, entry)
    const s = await stat(full)
    if (s.isFile() && entry.toLowerCase() === name.toLowerCase()) {
      return full
    }
    if (s.isDirectory()) {
      const nested = path.join(full, name)
      if (await pathExists(nested)) return nested
    }
  }
  return null
}

async function findFileByExtension(
  dir: string,
  ext: string
): Promise<string | null> {
  const entries = await readdir(dir)
  for (const entry of entries) {
    const full = path.join(dir, entry)
    const s = await stat(full)
    if (s.isFile() && entry.toLowerCase().endsWith(ext)) {
      return full
    }
    if (s.isDirectory()) {
      const nested = await readdir(full)
      for (const n of nested) {
        if (n.toLowerCase().endsWith(ext)) return path.join(full, n)
      }
    }
  }
  return null
}

export async function saveMarkdownAndEmbed(
  documentId: string,
  markdown: string,
  extractDir?: string
) {
  // Clear old vectors before re-embedding to avoid stale chunks
  try {
    await deleteVectorsByDocumentId(documentId)
  } catch (err) {
    console.error(
      `[saveMarkdownAndEmbed] failed to delete old vectors for ${documentId}:`,
      err
    )
  }

  const baseDir = getDocumentPath(documentId)
  await mkdir(`${baseDir}/images`, { recursive: true })

  // If extractDir exists, try to copy images to public path
  if (extractDir) {
    const imagesDir = path.join(extractDir, "images")
    const publicImagesDir = `${baseDir}/images`
    if (await pathExists(imagesDir)) {
      const files = await readdir(imagesDir)
      for (const f of files) {
        const src = path.join(imagesDir, f)
        const dst = path.join(publicImagesDir, f)
        const s = await stat(src)
        if (s.isFile()) {
          await copyFile(src, dst)
        }
      }
    }
  }

  // Extract table images from content_list.json / content_list_v2.json
  const tableImageUrls: string[] = []
  if (extractDir) {
    const found = await extractTableImageUrls(extractDir, documentId)
    tableImageUrls.push(...found)
  }

  // Inject <img> references into markdown so that regular chunks carry imageUrls.
  // MinerU outputs table HTML in full.md but omits the corresponding image references.
  const markdownWithImages = extractDir
    ? await injectTableImageReferences(markdown, extractDir, documentId)
    : markdown

  // Save full.md locally AND upload to Supabase with injected table images so
  // downstream recovery (e.g. chat route fallback) can see the complete picture set.
  await writeFile(`${baseDir}/full.md`, markdownWithImages, "utf-8")
  try {
    await uploadFile(
      getParsedFilePath(documentId, "full.md"),
      Buffer.from(markdownWithImages, "utf-8"),
      "text/markdown"
    )
  } catch (err) {
    console.error("[saveMarkdownAndEmbed] failed to upload full.md:", err)
  }

  if (env.USE_LANGCHAIN_INGEST) {
    const docFileType = getDoc(documentId)?.fileType
    const loader =
      docFileType === "pdf"
        ? new MineruPdfLoader({
            documentId,
            markdown: markdownWithImages,
            imageUrlMapper: (rel) => getPublicImageUrl(documentId, rel),
          })
        : new MarkdownLoader({
            documentId,
            markdown: markdownWithImages,
          })

    const describeImage =
      tableImageUrls.length > 0
        ? async (url: string): Promise<string | null> => {
            try {
              const localPath = getLocalImagePathFromPublicUrl(documentId, url)
              const { base64, mimeType } = await readImageAsBase64(localPath)
              return await describeTableImage(base64, mimeType)
            } catch (err) {
              console.error(
                `[saveMarkdownAndEmbed] vision read error for ${url}:`,
                err
              )
              return null
            }
          }
        : undefined

    const result = await runIngestPipeline({
      documentId,
      loader,
      sourceMarkdown: markdownWithImages,
      tableImageUrls,
      describeImage,
    })
    console.info(
      `[saveMarkdownAndEmbed] LangChain ingest complete for ${documentId}:`,
      result
    )
    return
  }

  const chunks = chunkMarkdown(markdownWithImages, (rel) =>
    getPublicImageUrl(documentId, rel)
  )

  // Generate vision descriptions for each table image and append as independent chunks
  const visionChunks: { text: string; imageUrl: string }[] = []
  if (tableImageUrls.length > 0) {
    for (const url of tableImageUrls) {
      try {
        const localPath = getLocalImagePathFromPublicUrl(documentId, url)
        const { base64, mimeType } = await readImageAsBase64(localPath)
        const description = await describeTableImage(base64, mimeType)
        if (description && description !== VISION_BUSY_PLACEHOLDER) {
          // 继承最近一个 text chunk 的 headings 以提供上下文
          const lastTextChunk = chunks[chunks.length - 1]
          const inheritedHeadings = lastTextChunk ? lastTextChunk.headings : []
          const contextPrefix =
            inheritedHeadings.length > 0
              ? `[章节上下文: ${inheritedHeadings.join(" > ")}] `
              : ""

          visionChunks.push({
            text: `${contextPrefix}${description}`,
            imageUrl: url,
          })
        }
      } catch (err: unknown) {
        console.error(`[saveMarkdownAndEmbed] vision error for ${url}:`, err)
      }
    }
  }

  const allChunks: (Chunk & {
    isTableVisionChunk?: boolean
    isTermSummary?: boolean
  })[] = [
    ...chunks,
    ...visionChunks.map((vc) => {
      const lastTextChunk = chunks[chunks.length - 1]
      return {
        text: vc.text,
        headings: lastTextChunk ? lastTextChunk.headings : ([] as string[]),
        imageUrls: [vc.imageUrl],
        imageCaptions: (() => {
          const ref = extractPrimaryDocumentReference(vc.text)
          return ref ? [ref] : undefined
        })(),
        isTableVisionChunk: true,
      }
    }),
  ]

  // Inject term summary chunk to improve recall for enumeration queries
  const lastTextChunk = chunks[chunks.length - 1]
  const termSummaryChunk = extractTermSummaryChunk(
    markdownWithImages,
    lastTextChunk?.headings ?? []
  )
  if (termSummaryChunk) {
    allChunks.push(termSummaryChunk)
  }

  if (allChunks.length > 0) {
    const texts = allChunks.map((c) => c.text)
    const embeddings = await embedTexts(texts)
    const vectors = allChunks.map((chunk, idx) => ({
      id: `${documentId}_${idx}`,
      values: embeddings[idx],
      metadata: {
        documentId,
        chunkIndex: idx,
        text: chunk.text,
        headings: chunk.headings,
        imageUrls: chunk.imageUrls,
        imageCaptions: chunk.imageCaptions,
        pageNumber: chunk.pageNumber,
        isTableVisionChunk: chunk.isTableVisionChunk === true,
        isTermSummary: chunk.isTermSummary === true,
      },
    }))
    await upsertVectors(vectors)
  }
}

async function extractTableImageUrls(
  extractDir: string,
  documentId: string
): Promise<string[]> {
  const urls: string[] = []
  try {
    // Helper: find the best matching content_list file in a directory
    async function findContentList(
      dir: string
    ): Promise<{ path: string; isV2: boolean } | null> {
      const entries = await readdir(dir)
      let fallback: { path: string; isV2: boolean } | null = null
      for (const entry of entries) {
        const lower = entry.toLowerCase()
        if (lower.includes("content_list") && lower.endsWith(".json")) {
          const full = path.join(dir, entry)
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

    let contentListResult = await findContentList(extractDir)
    let isV2 = contentListResult?.isV2 ?? false

    // If not found at root, check a single nested subfolder (old MinerU layout)
    if (!contentListResult) {
      const entries = await readdir(extractDir)
      for (const entry of entries) {
        const full = path.join(extractDir, entry)
        const s = await stat(full)
        if (s.isDirectory()) {
          const nested = await findContentList(full)
          if (nested) {
            if (nested.isV2) {
              contentListResult = nested
              isV2 = true
              break
            }
            if (!contentListResult) {
              contentListResult = nested
              isV2 = false
            }
          }
        }
      }
    }

    if (!contentListResult) {
      return urls
    }

    const contentListPath = contentListResult.path

    const raw = await readFile(contentListPath, "utf-8")
    const data = JSON.parse(raw) as unknown

    const entries = extractTableImageEntries(data)
    if (isV2 || entries.length > 0 || Array.isArray(data)) {
      for (const entry of entries) {
        if (
          entry.path.trim() !== "" &&
          !entry.path.endsWith("/") &&
          path.extname(entry.path)
        ) {
          urls.push(getPublicImageUrl(documentId, entry.path))
        }
      }
    }
  } catch (err) {
    console.error("[extractTableImageUrls] error:", err)
  }
  return Array.from(new Set(urls))
}

async function injectTableImageReferences(
  markdown: string,
  extractDir: string,
  documentId: string
): Promise<string> {
  try {
    // Re-use the same content_list discovery logic as extractTableImageUrls
    async function findContentList(
      dir: string
    ): Promise<{ path: string; isV2: boolean } | null> {
      const entries = await readdir(dir)
      let fallback: { path: string; isV2: boolean } | null = null
      for (const entry of entries) {
        const lower = entry.toLowerCase()
        if (lower.includes("content_list") && lower.endsWith(".json")) {
          const full = path.join(dir, entry)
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

    let contentListResult = await findContentList(extractDir)

    if (!contentListResult) {
      const entries = await readdir(extractDir)
      for (const entry of entries) {
        const full = path.join(extractDir, entry)
        const s = await stat(full)
        if (s.isDirectory()) {
          const nested = await findContentList(full)
          if (nested) {
            if (nested.isV2) {
              contentListResult = nested
              break
            }
            if (!contentListResult) {
              contentListResult = nested
            }
          }
        }
      }
    }

    if (!contentListResult) {
      return markdown
    }

    const raw = await readFile(contentListResult.path, "utf-8")
    const data = JSON.parse(raw) as unknown

    const tableImages = extractTableImageEntries(data)

    if (tableImages.length === 0) {
      return markdown
    }

    const resolvedTableImages: ResolvedTableImage[] = tableImages.map((entry) => ({
      url: getPublicImageUrl(documentId, entry.path),
      caption: entry.caption,
    }))

    return injectResolvedTableImageReferences(
      markdown,
      resolvedTableImages
    )
  } catch (err) {
    console.error("[injectTableImageReferences] error:", err)
    return markdown
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function extractTermSummaryChunk(
  markdown: string,
  headings: string[] = []
): (Chunk & { isTermSummary?: boolean }) | null {
  // Match lines like "4.2.1 城市绿地系统规划 urban green space system planning"
  const termRegex = /^(\d+(?:\.\d+)+)[\s\u3002.](.+)$/gm
  const terms: { code: string; name: string }[] = []
  const seen = new Set<string>()

  let match: RegExpExecArray | null
  while ((match = termRegex.exec(markdown)) !== null) {
    const code = match[1].trim()
    let name = match[2].trim()
    // Truncate very long names
    if (name.length > 80) {
      name = name.slice(0, 80) + "..."
    }
    const key = `${code} ${name}`
    if (!seen.has(key)) {
      seen.add(key)
      terms.push({ code, name })
    }
  }

  if (terms.length === 0) return null

  const summaryText = [
    "[文档术语与定义汇总]",
    `本文档共包含 ${terms.length} 个编号条目/术语定义：`,
    ...terms.map((t) => `${t.code} ${t.name}`),
    "以上为本文档全部编号条目，回答相关问题时请完整列出，不得遗漏。",
  ].join("\n")

  return {
    text: summaryText,
    headings,
    imageUrls: [],
    isTermSummary: true,
  }
}

function getLocalImagePathFromPublicUrl(
  documentId: string,
  publicUrl: string
): string {
  const baseDir = getDocumentPath(documentId)
  const apiPrefix = `/api/files/${documentId}/`
  const relative = publicUrl.startsWith(apiPrefix)
    ? publicUrl.slice(apiPrefix.length)
    : path.basename(publicUrl)
  return path.join(baseDir, "images", relative)
}

async function readImageAsBase64(
  filePath: string
): Promise<{ base64: string; mimeType: string }> {
  const buffer = await readFile(filePath)
  const ext = path.extname(filePath).toLowerCase()
  let mimeType = "image/png"
  if (ext === ".jpg" || ext === ".jpeg") mimeType = "image/jpeg"
  else if (ext === ".gif") mimeType = "image/gif"
  else if (ext === ".webp") mimeType = "image/webp"
  return { base64: buffer.toString("base64"), mimeType }
}

function getErrorMessage(err: unknown, fallback: string) {
  if (err instanceof Error) return err.message
  if (typeof err === "string") return err
  return fallback
}
