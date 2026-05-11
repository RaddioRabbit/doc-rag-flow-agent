import { NextRequest, NextResponse } from "next/server"
import { getUser } from "@/lib/auth/server"
import { env } from "@/lib/env"
import { embedTexts } from "@/lib/api/embedding"
import {
  queryVectors,
  fetchVectorsByIds,
  fetchAllMetadataByDocumentId,
} from "@/lib/api/pinecone"
import type { PineconeMetadata } from "@/lib/api/types"
import { client, isLLMOverloadError } from "@/lib/api/llm"
import {
  rerankChunks,
  enhanceContextWithGraph,
  fillGapsForListQuery,
  deduplicateChunks,
} from "@/lib/reranking"
import {
  runChatGraph,
  type ChatGraphStateType,
  type QueryIntent,
} from "@/lib/langchain/graphs/chat_graph"
import {
  buildDocumentReferenceTokens,
  DOCUMENT_REFERENCE_PATTERN,
  getDocumentReferenceBase,
  normalizeDocumentReference,
} from "@/lib/document-references"
import {
  buildImageReferenceCatalog,
  getRankedReferenceGroupUrls,
  isUsableImageUrl,
  type ImageReferenceCatalog,
  type ImageReferenceCatalogEntry,
} from "@/lib/chat/imageReferences"
import { getTableDividerSignatureFromBuffer } from "@/lib/chat/imageLayoutSignature"
import { getTableTitleSignatureFromBuffer } from "@/lib/chat/imageTitleSignature"
import { supplementCatalogWithOrphanContinuationImages } from "@/lib/chat/orphanImageRecovery"
import { getImageSizeFromBuffer } from "@/lib/chat/imageSize"
import { shouldUseBroadRecall } from "@/lib/chat/queryIntent"
import { supplementCatalogFromContentList } from "@/lib/chat/contentListCatalog"
import {
  getSessionById,
  updateSession,
} from "@/lib/supabase/repositories/sessionRepository"
import { createMessagesBatch } from "@/lib/supabase/repositories/messageRepository"
import { touchDocument } from "@/lib/supabase/repositories/documentRepository"
import { loadDocumentFromDb, getPublicImageUrl } from "@/lib/api/documents"
import { escapeRegExp } from "@/lib/utils"

interface InlineReplacement {
  searchText: string
  replacement: string
}

// Slice of the chat-graph state that the route still needs after retrieval +
// context assembly hands off to the LLM stream + image-reference resolver.
type AssembledChatState = Pick<
  ChatGraphStateType,
  | "finalChunks"
  | "contextText"
  | "imagesText"
  | "imageCandidates"
  | "imageInfoMap"
  | "candidateImageSet"
  | "candidateLabelMap"
  | "localImageCatalog"
>

function logShadowDiff(
  legacy: AssembledChatState,
  graph: AssembledChatState,
  meta: { documentId: string; intent: QueryIntent }
): void {
  const top = (state: AssembledChatState, n = 15): number[] =>
    state.finalChunks.slice(0, n).map((c) => c.metadata.chunkIndex)
  const legacyTop = top(legacy)
  const graphTop = top(graph)
  const graphSet = new Set(graphTop)
  const overlap =
    legacyTop.length === 0
      ? 1
      : legacyTop.filter((i) => graphSet.has(i)).length / legacyTop.length
  console.log("[shadow]", {
    documentId: meta.documentId,
    intent: meta.intent,
    overlapPct: Math.round(overlap * 100),
    legacyTop,
    graphTop,
    legacyCtxLen: legacy.contextText.length,
    graphCtxLen: graph.contextText.length,
  })
}

function applyInlineReplacements(
  content: string,
  replacements: InlineReplacement[]
): string {
  let nextContent = content
  for (const replacement of replacements) {
    if (!replacement.searchText) continue
    nextContent = nextContent.replace(
      new RegExp(escapeRegExp(replacement.searchText), "g"),
      replacement.replacement
    )
  }
  return nextContent
}

function pickCaptionForGroups(
  localCaption: string | undefined,
  catalogEntry: ImageReferenceCatalogEntry | undefined,
  groups: Iterable<string>
): string | undefined {
  const preferredGroups = new Set(
    Array.from(groups, (group) => getDocumentReferenceBase(group))
  )

  if (localCaption) {
    const localBase = getDocumentReferenceBase(localCaption)
    if (preferredGroups.size === 0 || preferredGroups.has(localBase)) {
      return localCaption
    }
  }

  if (catalogEntry) {
    for (const caption of catalogEntry.captions) {
      if (preferredGroups.has(getDocumentReferenceBase(caption))) {
        return caption
      }
    }
  }

  return localCaption || catalogEntry?.captions.values().next().value
}

function isAncillaryDocumentReference(
  content: string,
  reference: string,
  startIndex?: number
): boolean {
  if (!reference) return false

  if (typeof startIndex === "number") {
    const prefix = content.slice(Math.max(0, startIndex - 6), startIndex)
    return /(参见|详见)\s*$/u.test(prefix)
  }

  const pattern = new RegExp(escapeRegExp(reference), "g")
  let match: RegExpExecArray | null
  while ((match = pattern.exec(content)) !== null) {
    const prefix = content.slice(Math.max(0, match.index - 6), match.index)
    if (/(参见|详见)\s*$/u.test(prefix)) continue
    return false
  }

  return false
}

async function buildImageCatalogFromMarkdown(
  documentId: string
): Promise<ImageReferenceCatalog | null> {
  try {
    const { downloadFile, getParsedFilePath } = await import(
      "@/lib/supabase/storage"
    )
    const { chunkMarkdown } = await import("@/lib/api/chunker")
    const buffer = await downloadFile(getParsedFilePath(documentId, "full.md"))
    const markdown = buffer.toString("utf-8")
    const chunks = chunkMarkdown(markdown, (rel) =>
      getPublicImageUrl(documentId, rel)
    )
    const catalog = buildImageReferenceCatalog(
      chunks.map((c) => ({
        text: c.text,
        headings: c.headings,
        imageUrls: c.imageUrls,
        imageCaptions: c.imageCaptions,
      }))
    )
    console.log(
      "[chat][TRACE] buildImageCatalogFromMarkdown chunks:",
      chunks.length,
      "groups:",
      Array.from(catalog.referenceGroupToUrls.entries()).map(([k, v]) => ({
        group: k,
        urls: v,
      }))
    )
    return catalog
  } catch (err) {
    console.error("[chat] failed to build image catalog from markdown:", err)
    return null
  }
}

export interface ChatMessage {
  role: "user" | "assistant"
  content: string
}

export interface ChatRequest {
  documentId: string
  sessionId?: string
  messages: ChatMessage[]
}

export async function POST(req: Request) {
  try {
    const user = await getUser()
    if (!user) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized" }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    }

    const body = (await req.json()) as ChatRequest
    const { documentId, sessionId, messages } = body

    if (!documentId || !messages || messages.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Missing documentId or messages",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
    }

    // Validate document exists
    const doc = await loadDocumentFromDb(documentId)
    if (!doc) {
      return new Response(
        JSON.stringify({ success: false, error: "Document not found" }),
        { status: 404, headers: { "Content-Type": "application/json" } }
      )
    }

    // Validate session if provided
    if (sessionId) {
      const session = await getSessionById(sessionId)
      if (!session) {
        return new Response(
          JSON.stringify({ success: false, error: "会话不存在" }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        )
      }
      if (session.document_id !== documentId) {
        return new Response(
          JSON.stringify({ success: false, error: "会话与文档不匹配" }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        )
      }
    }

    const lastUserMessage = messages.filter((m) => m.role === "user").pop()
    if (!lastUserMessage) {
      return new Response(
        JSON.stringify({ success: false, error: "No user message found" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
    }

    const question = lastUserMessage.content

    // Async touch document and session (fire-and-forget)
    if (sessionId) {
      touchDocument(documentId).catch(() => {})
      updateSession(sessionId, {}).catch(() => {})
    }

    // Broad recall is required for appendix/table list queries; otherwise we
    // miss late-document chunks and the model falls back to generic 正文原则.
    const isEnumerationQuery = shouldUseBroadRecall(question)
    const intent: QueryIntent = isEnumerationQuery ? "enumeration" : "normal"

    // Sprint 3: retrieval + context assembly is now a LangGraph state machine.
    // The legacy inline pipeline below is preserved as `runLegacyAssembly` so
    // that USE_LANGCHAIN_PIPELINE=false runs both side by side and logs a diff
    // (shadow mode), while =true switches the route to the graph output.
    const runLegacyAssembly = async (): Promise<AssembledChatState> => {
      // 1. Embed question
      const [questionEmbedding] = await embedTexts([question])

      // 2. Query Pinecone
      // Enumeration queries need broader recall, but 200 matches plus graph
      // expansion made the request slow and let early unrelated chunks crowd out
      // later appendix/table sections before reranking.
      const TOP_K = isEnumerationQuery ? 80 : 30
      const { matches } = await queryVectors(questionEmbedding, TOP_K, {
        documentId,
      })

      // 3. Expand context with neighboring chunks for better continuity
      const relatedIndices = new Set<number>()
      const matchIds = new Set<string>()
      const neighborWindow = isEnumerationQuery ? 3 : 2
      for (const match of matches) {
        matchIds.add(match.id)
        if (match.metadata?.chunkIndex !== undefined) {
          relatedIndices.add(match.metadata.chunkIndex)
          // Include neighbors on each side to cover fragmented sections
          for (let offset = 1; offset <= neighborWindow; offset++) {
            if (match.metadata.chunkIndex - offset >= 0) {
              relatedIndices.add(match.metadata.chunkIndex - offset)
            }
            relatedIndices.add(match.metadata.chunkIndex + offset)
          }
        }
      }

      const extraIds = Array.from(relatedIndices)
        .map((idx) => `${documentId}_${idx}`)
        .filter((id) => !matchIds.has(id))

      let extraMetadata: PineconeMetadata[] = []
      if (extraIds.length > 0) {
        try {
          extraMetadata = await fetchVectorsByIds(extraIds)
        } catch (err) {
          console.error("[chat] failed to fetch neighbor chunks:", err)
        }
      }

      // Keep original high-similarity matches ahead of neighbor expansions.
      // Sorting by chunkIndex here caused front-of-document sections to crowd out
      // relevant later appendix/table chunks before reranking.
      const prioritizedMatches = [
        ...matches.map((m) => ({ ...m, isOriginalMatch: true })),
        ...extraMetadata.map((m) => ({
          id: `${m.documentId}_${m.chunkIndex}`,
          metadata: m,
          score: 0,
          isOriginalMatch: false,
        })),
      ]

      // Deduplicate by id and limit total context chunks
      const MAX_CONTEXT_CHUNKS = isEnumerationQuery ? 140 : 50
      const MAX_NEIGHBOR_CHUNKS = isEnumerationQuery ? 60 : 20
      const seenIds = new Set<string>()
      const initialChunks: {
        id: string
        score: number
        metadata: PineconeMetadata
      }[] = []
      let neighborCount = 0
      for (const match of prioritizedMatches) {
        if (!match.metadata) continue
        if (seenIds.has(match.id)) continue
        if (!match.isOriginalMatch) {
          if (neighborCount >= MAX_NEIGHBOR_CHUNKS) continue
          neighborCount += 1
        }
        seenIds.add(match.id)
        initialChunks.push({
          id: match.id,
          score: match.score ?? 0,
          metadata: match.metadata,
        })
        if (initialChunks.length >= MAX_CONTEXT_CHUNKS) break
      }

      // 4. Graph-enhanced reranking
      const rerankedChunks = await rerankChunks(initialChunks, {
        query: question,
        documentId,
        queryEmbedding: questionEmbedding,
        maxChunks: isEnumerationQuery ? 60 : 30,
        isEnumerationQuery,
        skipGraphAugmentation: isEnumerationQuery,
      })

      // 5. For enumeration queries, fill gaps to recover missing list items
      let finalChunks = rerankedChunks
      if (isEnumerationQuery) {
        finalChunks = await fillGapsForListQuery(rerankedChunks, documentId, 15)
        finalChunks = deduplicateChunks(finalChunks)
      }

      // 6. Build enhanced context text
      const { contextText } = await enhanceContextWithGraph(finalChunks, {
        query: question,
        documentId,
        queryEmbedding: questionEmbedding,
        expandNeighbors: isEnumerationQuery,
        maxChunks: isEnumerationQuery ? 60 : 30,
        maxContextTokens: isEnumerationQuery ? 9000 : 6000,
        skipRelatedEntities: isEnumerationQuery,
      })

      // Collect image candidates from finalChunks. For each URL we accumulate
      // ALL known captions and headings — using a Set avoids the previous bug
      // where a later chunk carrying `undefined` caption overwrote a valid one
      // and starved the downstream reference-matching logic.
      const imageInfoMap: ChatGraphStateType["imageInfoMap"] = new Map()
      const originalMatchIds = new Set(matches.map((m) => m.id))
      for (const chunk of finalChunks) {
        if (!chunk.metadata?.imageUrls) continue
        const urls = chunk.metadata.imageUrls
        const captions = chunk.metadata.imageCaptions || []
        const headings = chunk.metadata.headings || []
        const chunkIsOriginal = originalMatchIds.has(chunk.id)
        for (let i = 0; i < urls.length; i++) {
          const url = urls[i]
          if (!url) continue
          const entry = imageInfoMap.get(url) ?? {
            score: 0,
            captions: new Set<string>(),
            headings: new Set<string>(),
            isOriginalMatch: false,
          }
          const cap = captions[i]
          if (cap) entry.captions.add(cap)
          for (const h of headings) {
            if (h) entry.headings.add(h)
          }
          entry.score = Math.max(entry.score, chunk.score)
          entry.isOriginalMatch = entry.isOriginalMatch || chunkIsOriginal
          imageInfoMap.set(url, entry)
        }
      }
      const topImages = Array.from(imageInfoMap.entries())
        .sort((a, b) => b[1].score - a[1].score)
        .slice(0, 20)
      const imageCandidates = topImages.map(([url, info], index) => {
        const caption = info.captions.values().next().value
        const label = caption || `图${index + 1}`
        return { url, info, label }
      })
      const candidateImageSet = new Set(imageCandidates.map(({ url }) => url))
      const candidateLabelMap = new Map(
        imageCandidates.map((candidate) => [candidate.url, candidate.label])
      )
      const localImageCatalog = buildImageReferenceCatalog(
        finalChunks
          .map((chunk) => chunk.metadata)
          .filter((metadata): metadata is PineconeMetadata => !!metadata)
      )
      const imagesText = imageCandidates
        .map(({ url, label }) => `- 编号: ${label} → ${url}`)
        .join("\n")

      return {
        finalChunks,
        contextText,
        imagesText,
        imageCandidates,
        imageInfoMap,
        candidateImageSet,
        candidateLabelMap,
        localImageCatalog,
      }
    }

    let assembled: AssembledChatState
    if (env.USE_LANGCHAIN_PIPELINE) {
      assembled = await runChatGraph({ documentId, question, intent })
    } else {
      const [legacyResult, graphResult] = await Promise.allSettled([
        runLegacyAssembly(),
        runChatGraph({ documentId, question, intent }),
      ])
      if (legacyResult.status === "rejected") {
        throw legacyResult.reason
      }
      if (graphResult.status === "fulfilled") {
        logShadowDiff(legacyResult.value, graphResult.value, {
          documentId,
          intent,
        })
      } else {
        console.error("[shadow] chat_graph failed:", graphResult.reason)
      }
      assembled = legacyResult.value
    }

    const {
      finalChunks,
      contextText,
      imagesText,
      imageCandidates,
      imageInfoMap,
      candidateImageSet,
      candidateLabelMap,
      localImageCatalog,
    } = assembled
    const topImageUrls = imageCandidates.map(({ url }) => url)

    const systemPrompt = `你是基于文档的AI助手。请根据提供的文档内容回答用户问题。

    重要规则：
    1. 如果文档内容中包含HTML表格（<table>标签），请在回答中保留原始的HTML表格格式，以便前端能够正确渲染带合并单元格的表格。不要将其转换为纯文本列表或Markdown表格。
    2. 如果提供的"相关图片"中包含表格图片、图示或与问题直接相关的截图，请在分析时参考这些图片内容。如果你引用了某张图片或表格，请在回答中提及它的编号（如"图4.0.1"、"表3.1.8"），系统会根据编号自动返回对应图片。
    3. 当回答涉及文档中的图片或表格时，请确保引用对应的图片编号（如"图4.0.1"），这样用户可以通过查看原始图片更好地理解回答。如果图片有明确编号，请在回答中直接使用该编号引用。
    4. 特别注意：当用户询问关于"要求"、"标准"、"数值"、"指标"或具体参数时，请优先分析文档中的表格内容，因为这些关键信息通常存储在表格中。
    5. 当用户询问"有哪些"、"有什么"、"全部"、"列出"、"所有"、"一共"、"几个"、"多少条"、"具体"、"详细"等要求完整枚举的问题时，你必须基于文档内容完整列出所有相关条目，不得遗漏、自行合并或截断。如果条目较多，可以分组呈现，但必须确保每一项都被包含。
    6. 严禁编造文档中不存在的表格列、数据或结论。如果文档表格只有特定列，必须如实反映，禁止为让表格看起来完整而添加新列。
    7. 如果上下文信息不足以完整回答问题，请明确说明根据现有文档内容能回答的部分，不要猜测缺失内容。
    8. 【关键】如果你引用了文档中的图片或表格，必须使用文档中真实的编号（如"图4.0.1"、"表3.2.4"）。严禁使用图片URL中的hash字符串作为编号。系统会自动将你写出的编号替换为 inline 图片展示在回复中。
    9. 仅引用回答当前问题所必需的图片或表格编号。若正文只是顺带出现“参见表X”“详见图Y”等延伸阅读提示，而用户没有追问该内容，不要额外引用这些编号，也不要展开解释该图片/表格。

    请尽可能准确、简洁。`

    const userPrompt = `### 文档内容
${contextText}

### 相关图片
${imagesText || "无"}

### 用户问题
${question}`

    const allMessages = [
      { role: "user" as const, content: `${systemPrompt}\n\n${userPrompt}` },
    ]

    const stream = await client.chat.completions.create({
      model: env.LLM_MODEL,
      max_tokens: 4096,
      messages: allMessages,
      stream: true,
    })

    const encoder = new TextEncoder()

    const readable = new ReadableStream({
      async start(controller) {
        const sendEvent = (event: string, data: object) => {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          )
        }

        let fullResponse = ""
        let finishReason = "stop"
        let imagesPayload: { url: string; alt: string; caption?: string }[] = []

        try {
          for await (const chunk of stream) {
            const text = chunk.choices[0]?.delta?.content
            if (text) {
              fullResponse += text
              sendEvent("message", { content: text })
            }
            if (chunk.choices[0]?.finish_reason) {
              finishReason = chunk.choices[0].finish_reason
            }
          }

          // Determine referenced images by URL / caption / heading.
          const stripWs = (s: string) => s.replace(/\s+/g, "")
          let referencedUrls: string[] = []
          for (const [url, info] of imageInfoMap.entries()) {
            if (!candidateImageSet.has(url)) continue
            const label = candidateLabelMap.get(url)
            const referenceTokens = buildDocumentReferenceTokens([
              ...info.captions,
              label,
            ])

            // 1) direct URL mention (rare but authoritative)
            if (fullResponse.includes(url)) {
              referencedUrls.push(url)
              continue
            }

            // 2) any known reference token matches (raw or whitespace-normalized)
            let referenceHit = false
            for (const token of referenceTokens) {
              if (!token) continue
              if (
                fullResponse.includes(token) &&
                !isAncillaryDocumentReference(fullResponse, token)
              ) {
                referenceHit = true
                break
              }
            }
            if (referenceHit) {
              referencedUrls.push(url)
              continue
            }
          }

          // 3) Regex scan for any "图1" / "图1.1" / "图ABC" style references so
          //    hash-like or fallback labels can still map back to the right image.
          const seenResponseRefs = new Set<string>()
          const responseRefs: Array<{ rawRef: string; normalizedRef: string }> =
            []
          const figRefRegex = new RegExp(DOCUMENT_REFERENCE_PATTERN)
          let fm: RegExpExecArray | null
          while ((fm = figRefRegex.exec(fullResponse)) !== null) {
            const rawRef = fm[0]
            if (isAncillaryDocumentReference(fullResponse, rawRef, fm.index)) {
              continue
            }
            const normRef = normalizeDocumentReference(rawRef)
            if (seenResponseRefs.has(normRef)) continue
            seenResponseRefs.add(normRef)
            responseRefs.push({ rawRef, normalizedRef: normRef })
          }

          // Conservative fallback: only auto-attach a single high-confidence
          // image when the answer clearly talks about a visual/table but fails
          // to include the canonical reference number.
          if (referencedUrls.length === 0) {
            const responseSuggestsVisualReference =
              /图片|图示|截图|图表|表格|见图|见表|如下图|如下表|该图|该表|这张图|这张表/u.test(
                fullResponse
              )
            if (responseSuggestsVisualReference) {
              const fallbackCandidates = Array.from(imageInfoMap.entries())
                .filter(
                  ([url, info]) =>
                    candidateImageSet.has(url) &&
                    info.isOriginalMatch &&
                    info.score > 0.8
                )
                .sort((a, b) => b[1].score - a[1].score)

              if (fallbackCandidates.length === 1) {
                referencedUrls.push(fallbackCandidates[0][0])
              }
            }
          }

          // If one page of a continued table/figure is referenced, include the
          // sibling pages that share the same document reference. We must look
          // beyond the currently retrieved chunks; otherwise continuation pages
          // disappear whenever only the first page of the table was retrieved.
          let documentImageCatalog = localImageCatalog
          let documentMetadata: PineconeMetadata[] = []
          if (referencedUrls.length > 0) {
            try {
              documentMetadata = await fetchAllMetadataByDocumentId(documentId)
              documentImageCatalog = buildImageReferenceCatalog(documentMetadata)
            } catch (err) {
              console.error(
                "[chat] failed to build document image catalog:",
                err
              )
            }
            // Supplement with content_list.json for old documents where Pinecone
            // metadata may be missing continuation-table captions.
            const {
              downloadFile,
              getParsedFilePath,
              getParsedImagePath,
              listFiles,
            } = await import(
              "@/lib/supabase/storage"
            )
            const { extractTableImageEntries } = await import(
              "@/lib/api/parser"
            )
            documentImageCatalog = await supplementCatalogFromContentList(
              documentId,
              documentImageCatalog,
              {
                listFiles,
                downloadFile,
                getParsedFilePath,
                getPublicImageUrl,
                extractTableImageEntries,
              }
            )
            // Hardcore fallback: parse full.md directly to recover any image
            // captions that never made it into Pinecone or content_list.
            const markdownCatalog =
              await buildImageCatalogFromMarkdown(documentId)
            if (markdownCatalog) {
              // Markdown is a weak fallback source. It may reflect stale
              // caption/image bindings from old parsed artifacts, so it should
              // only fill gaps, never overwrite an existing grouped image.
              for (const [url, entry] of markdownCatalog.imageMetaByUrl) {
                const existing = documentImageCatalog.imageMetaByUrl.get(url)
                if (!existing) {
                  documentImageCatalog.imageMetaByUrl.set(url, entry)
                  continue
                }

                if (existing.captions.size === 0) {
                  for (const cap of entry.captions) existing.captions.add(cap)
                }
                if (existing.headings.size === 0) {
                  for (const h of entry.headings) existing.headings.add(h)
                }
                if (existing.texts.size === 0) {
                  for (const t of entry.texts) existing.texts.add(t)
                }
              }
              for (const [url, groups] of markdownCatalog.urlToReferenceGroups) {
                const existingGroups =
                  documentImageCatalog.urlToReferenceGroups.get(url)
                if (existingGroups && existingGroups.size > 0) {
                  continue
                }

                const nextGroups = new Set<string>()
                for (const g of groups) nextGroups.add(g)
                if (nextGroups.size === 0) continue

                documentImageCatalog.urlToReferenceGroups.set(url, nextGroups)
              }
              for (const [group, urls] of markdownCatalog.referenceGroupToUrls) {
                const existingUrls =
                  documentImageCatalog.referenceGroupToUrls.get(group) ?? []
                for (const u of urls) {
                  const existingUrlGroups =
                    documentImageCatalog.urlToReferenceGroups.get(u)
                  if (!existingUrlGroups || !existingUrlGroups.has(group)) {
                    continue
                  }
                  if (!existingUrls.includes(u)) existingUrls.push(u)
                }
                if (existingUrls.length > 0) {
                  documentImageCatalog.referenceGroupToUrls.set(
                    group,
                    existingUrls
                  )
                }
              }
            }
            documentImageCatalog =
              await supplementCatalogWithOrphanContinuationImages(
                documentId,
                documentImageCatalog,
                referencedUrls,
                {
                  listFiles,
                  downloadFile,
                  getParsedImagePath,
                  getPublicImageUrl,
                  getImageSize: async (buffer) => getImageSizeFromBuffer(buffer),
                  getImageLayoutSignature: async (buffer) =>
                    getTableDividerSignatureFromBuffer(buffer),
                  getImageTitleSignature: async (buffer) =>
                    getTableTitleSignatureFromBuffer(buffer),
                }
              )
          }

          console.log("[chat][TRACE] referencedUrls:", referencedUrls)
          console.log(
            "[chat][TRACE] local catalog groups:",
            Array.from(localImageCatalog.referenceGroupToUrls.entries()).map(
              ([k, v]) => ({ group: k, urls: v })
            )
          )
          console.log(
            "[chat][TRACE] document catalog groups:",
            Array.from(documentImageCatalog.referenceGroupToUrls.entries()).map(
              ([k, v]) => ({ group: k, urls: v })
            )
          )

          const responseRefToUrl = new Map<string, string>()
          const responseRefGroups = new Set<string>()
          const preferredUrlOrder = topImageUrls
          const getRankedUrlsForGroup = (group: string) => {
            const documentRanked = getRankedReferenceGroupUrls(
              documentImageCatalog,
              group,
              {
                preferredUrls: preferredUrlOrder,
              }
            ).filter(isUsableImageUrl)
            if (documentRanked.length > 0) return documentRanked

            return getRankedReferenceGroupUrls(localImageCatalog, group, {
              preferredUrls: preferredUrlOrder,
            }).filter(isUsableImageUrl)
          }

          if (responseRefs.length > 0) {
            const explicitReferencedUrls: string[] = []
            for (const { rawRef, normalizedRef } of responseRefs) {
              const rankedUrls = getRankedUrlsForGroup(normalizedRef)
              if (rankedUrls.length > 0) {
                const primaryUrl = rankedUrls[0]
                responseRefToUrl.set(rawRef, primaryUrl)
                responseRefGroups.add(normalizedRef)
                if (!explicitReferencedUrls.includes(primaryUrl)) {
                  explicitReferencedUrls.push(primaryUrl)
                }
                continue
              }

              for (const [url, info] of imageInfoMap.entries()) {
                if (!candidateImageSet.has(url)) continue
                const label = candidateLabelMap.get(url)
                const referenceTokens = buildDocumentReferenceTokens([
                  ...info.captions,
                  label,
                ])
                let matched = false
                for (const token of referenceTokens) {
                  if (
                    token &&
                    normalizeDocumentReference(token) === normalizedRef
                  ) {
                    matched = true
                    break
                  }
                }
                if (!matched) continue
                responseRefToUrl.set(rawRef, url)
                responseRefGroups.add(normalizedRef)
                if (!explicitReferencedUrls.includes(url)) {
                  explicitReferencedUrls.push(url)
                }
                break
              }
            }

            if (explicitReferencedUrls.length > 0) {
              referencedUrls = [
                ...explicitReferencedUrls,
                ...referencedUrls.filter(
                  (url) => !explicitReferencedUrls.includes(url)
                ),
              ]
            }
          }

          const expandedUrls = new Set(
            referencedUrls.filter((url) => isUsableImageUrl(url))
          )
          const displayGroupsByUrl = new Map<string, Set<string>>()
          const groupsToExpand = new Set<string>()

          if (responseRefGroups.size > 0) {
            for (const group of responseRefGroups) {
              groupsToExpand.add(group)
            }
          } else {
            for (const url of Array.from(expandedUrls)) {
              const groups =
                documentImageCatalog.urlToReferenceGroups.get(url) ??
                localImageCatalog.urlToReferenceGroups.get(url) ??
                new Set<string>()
              for (const group of groups) {
                groupsToExpand.add(group)
              }
            }
          }

          for (const url of Array.from(expandedUrls)) {
            const groups =
              documentImageCatalog.urlToReferenceGroups.get(url) ??
              localImageCatalog.urlToReferenceGroups.get(url) ??
              new Set<string>()
            const matchedGroups = new Set<string>()
            for (const group of groups) {
              if (groupsToExpand.has(group)) matchedGroups.add(group)
            }
            if (matchedGroups.size > 0) {
              displayGroupsByUrl.set(url, matchedGroups)
            }
          }

          for (const group of groupsToExpand) {
            for (const siblingUrl of getRankedUrlsForGroup(group)) {
              if (!isUsableImageUrl(siblingUrl)) continue
              expandedUrls.add(siblingUrl)
              const existingGroups = displayGroupsByUrl.get(siblingUrl) ?? new Set<string>()
              existingGroups.add(group)
              displayGroupsByUrl.set(siblingUrl, existingGroups)
            }
          }

          // Brute-force scan all document metadata for continuation pages that
          // catalog grouping missed. This covers old documents where Pinecone
          // metadata lacks proper captions but the chunk text still contains the
          // figure reference (e.g. in an HTML img alt attribute or nearby text).
          if (documentMetadata.length > 0) {
            for (const group of groupsToExpand) {
              const continuationLabel = `${group}（续）`
              for (const meta of documentMetadata) {
                const text = meta.text || ""
                const captions = meta.imageCaptions || []
                const textHit =
                  text.includes(group) || text.includes(continuationLabel)
                const imageUrls = meta.imageUrls || []
                for (let index = 0; index < imageUrls.length; index++) {
                  const imgUrl = imageUrls[index]
                  if (!imgUrl || !isUsableImageUrl(imgUrl)) continue

                  const caption = captions[index] || ""
                  const captionHit =
                    !!caption &&
                    (() => {
                      const base = getDocumentReferenceBase(caption)
                      return base === group || caption === continuationLabel
                    })()
                  const groupedHit =
                    documentImageCatalog.urlToReferenceGroups
                      .get(imgUrl)
                      ?.has(group) ?? false
                  const singleImageTextFallback =
                    imageUrls.length === 1 && textHit

                  if (captionHit || groupedHit || singleImageTextFallback) {
                    expandedUrls.add(imgUrl)
                    const existingGroups =
                      displayGroupsByUrl.get(imgUrl) ?? new Set<string>()
                    existingGroups.add(group)
                    displayGroupsByUrl.set(imgUrl, existingGroups)
                  }
                }
              }
            }
          }

          console.log(
            "[chat][TRACE] expandedUrls:",
            Array.from(expandedUrls)
          )

          // Cap final images to avoid flooding the UI
          const MAX_IMAGES_RETURNED = 6
          const displayUrls = Array.from(expandedUrls).slice(
            0,
            MAX_IMAGES_RETURNED
          )
          const cappedUrls = displayUrls

          // Build inline markdown image replacements so pictures render INSIDE the bubble
          const inlineReplacements: InlineReplacement[] = []
          for (const [rawRef, url] of responseRefToUrl.entries()) {
            if (!cappedUrls.includes(url)) continue
            inlineReplacements.push({
              searchText: rawRef,
              replacement: `![${stripWs(rawRef)}](${url})`,
            })
          }
          const responseWithInlineImages = applyInlineReplacements(
            fullResponse,
            inlineReplacements
          )
          if (inlineReplacements.length > 0) {
            sendEvent("content_replace", { replacements: inlineReplacements })
          }

          imagesPayload = displayUrls.map((url) => {
            const meta =
              finalChunks.find((c) => c.metadata?.imageUrls?.includes(url))
                ?.metadata ??
              undefined
            const idx = meta?.imageUrls?.indexOf(url) ?? -1
            const localCaption =
              idx >= 0 && meta?.imageCaptions?.[idx]
                ? meta.imageCaptions[idx]
                : undefined
            const catalogEntry =
              documentImageCatalog.imageMetaByUrl.get(url) ??
              localImageCatalog.imageMetaByUrl.get(url)
            const caption = pickCaptionForGroups(
              localCaption,
              catalogEntry,
              displayGroupsByUrl.get(url) ?? new Set<string>()
            )
            const headings =
              meta?.headings && meta.headings.length > 0
                ? meta.headings
                : catalogEntry
                  ? Array.from(catalogEntry.headings)
                  : []
            return {
              url,
              alt: headings.join(" / ") || "相关图片",
              caption,
            }
          })

          if (imagesPayload.length > 0) {
            sendEvent("images", { images: imagesPayload })
          }

          // Persist messages before closing the stream so the write completes
          // before the Serverless function is frozen/terminated.
          if (sessionId) {
            const messagesToSave = [
              { session_id: sessionId, role: "user", content: question },
              {
                session_id: sessionId,
                role: "assistant",
                content: responseWithInlineImages,
                images: imagesPayload.length > 0 ? imagesPayload : null,
              },
            ]
            try {
              await createMessagesBatch(messagesToSave)
            } catch (err) {
              console.error("[chat] failed to persist messages:", err)
            }
          }

          sendEvent("done", { finishReason })
          controller.close()
        } catch (err) {
          console.error("[chat] stream error:", err)
          sendEvent("error", { error: "Stream interrupted" })
          controller.close()
        }
      },
    })

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    })
  } catch (err: unknown) {
    console.error("[chat] error:", err)
    if (isLLMOverloadError(err)) {
      return new Response(
        JSON.stringify({ success: false, error: "服务繁忙，请稍后重试" }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    }
    return new Response(
      JSON.stringify({ success: false, error: "聊天服务异常，请稍后重试" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    )
  }
}
