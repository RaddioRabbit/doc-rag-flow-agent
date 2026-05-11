/**
 * Smoke test: Sprint 2 LangChain retriever vs the legacy chat-route retrieval.
 *
 * For a real Pinecone-indexed document, run both pipelines on a normal query
 * and an enumeration query, then compare the top-N reranked chunkIndex sets.
 *
 * Pass criteria: ≥ OVERLAP_TARGET (default 80%) overlap on every query.
 *
 * Usage:
 *   tsx --env-file=.env.local scripts/smoke-langchain-retriever.ts                # auto-discover
 *   tsx --env-file=.env.local scripts/smoke-langchain-retriever.ts <documentId>
 *   tsx --env-file=.env.local scripts/smoke-langchain-retriever.ts <documentId> "自定义问题"
 *
 * Required env (validated by lib/env.ts on import):
 *   - BAILIAN_API_KEY, PINECONE_API_KEY, PINECONE_INDEX_NAME (live calls)
 *   - MINERU_API_TOKEN, LLM_API_KEY (validation-only — any non-empty value)
 */

import type { EmbeddingsInterface } from "@langchain/core/embeddings"
import { Pinecone } from "@pinecone-database/pinecone"

import { embedTexts } from "../lib/api/embedding"
import { queryVectors, fetchVectorsByIds } from "../lib/api/pinecone"
import { rerankChunks, type RankedChunk } from "../lib/reranking"
import type { PineconeMetadata } from "../lib/api/types"
import { shouldUseBroadRecall } from "../lib/chat/queryIntent"
import { getRetriever } from "../lib/langchain/retrievers/document_retriever"
import { env } from "../lib/env"

const OVERLAP_TARGET = 0.8
const COMPARE_TOP = 15

const bailianEmbeddings: EmbeddingsInterface = {
  embedQuery: async (text: string) => {
    const [vec] = await embedTexts([text])
    return vec
  },
  embedDocuments: async (texts: string[]) => embedTexts(texts),
}

async function runLegacy(documentId: string, question: string): Promise<RankedChunk[]> {
  const isEnum = shouldUseBroadRecall(question)
  const [emb] = await embedTexts([question])
  const TOP_K = isEnum ? 80 : 30
  const neighborWindow = isEnum ? 3 : 2
  const MAX_NEIGHBOR_CHUNKS = isEnum ? 60 : 20
  const MAX_CONTEXT_CHUNKS = isEnum ? 140 : 50

  const { matches } = await queryVectors(emb, TOP_K, { documentId })

  const relatedIndices = new Set<number>()
  const matchIds = new Set<string>()
  for (const match of matches) {
    matchIds.add(match.id)
    if (match.metadata?.chunkIndex !== undefined) {
      relatedIndices.add(match.metadata.chunkIndex)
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

  const extraMetadata =
    extraIds.length > 0 ? await fetchVectorsByIds(extraIds) : []

  const prioritized = [
    ...matches.map((m) => ({ ...m, isOriginal: true })),
    ...extraMetadata.map((m) => ({
      id: `${m.documentId}_${m.chunkIndex}`,
      metadata: m,
      score: 0,
      isOriginal: false,
    })),
  ]

  const seen = new Set<string>()
  const initialChunks: { id: string; score: number; metadata: PineconeMetadata }[] = []
  let neighborCount = 0
  for (const m of prioritized) {
    if (!m.metadata) continue
    if (seen.has(m.id)) continue
    if (!m.isOriginal) {
      if (neighborCount >= MAX_NEIGHBOR_CHUNKS) continue
      neighborCount++
    }
    seen.add(m.id)
    initialChunks.push({ id: m.id, score: m.score ?? 0, metadata: m.metadata })
    if (initialChunks.length >= MAX_CONTEXT_CHUNKS) break
  }

  return rerankChunks(initialChunks, {
    query: question,
    documentId,
    queryEmbedding: emb,
    maxChunks: isEnum ? 60 : 30,
    isEnumerationQuery: isEnum,
    skipGraphAugmentation: isEnum,
  })
}

async function runLangChain(documentId: string, question: string): Promise<number[]> {
  const intent = shouldUseBroadRecall(question) ? "enumeration" : "normal"
  const retriever = getRetriever({
    documentId,
    intent,
    embeddings: bailianEmbeddings,
  })
  const docs = await retriever.invoke(question)
  return docs.map((d) => (d.metadata as PineconeMetadata).chunkIndex)
}

function formatList(values: number[]): string {
  return values.length ? values.join(", ") : "(empty)"
}

interface CompareResult {
  query: string
  pass: boolean
  overlap: number
  legacyTop: number[]
  lcTop: number[]
  legacyTotal: number
  lcTotal: number
  elapsedSec: string
}

async function compare(documentId: string, question: string): Promise<CompareResult> {
  const intentLabel = shouldUseBroadRecall(question) ? "enumeration" : "normal"
  console.log(`\n=== "${question}"  [${intentLabel}] ===`)

  const t0 = Date.now()
  const [legacy, lcChunkIndices] = await Promise.all([
    runLegacy(documentId, question),
    runLangChain(documentId, question),
  ])
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1)

  const legacyTop = legacy.slice(0, COMPARE_TOP).map((c) => c.metadata.chunkIndex)
  const lcTop = lcChunkIndices.slice(0, COMPARE_TOP)
  const lcSet = new Set(lcTop)
  const intersection = legacyTop.filter((i) => lcSet.has(i))
  const overlap = legacyTop.length === 0 ? 0 : intersection.length / legacyTop.length

  console.log(`  legacy    top-${COMPARE_TOP} (${legacy.length} ranked):    [${formatList(legacyTop)}]`)
  console.log(`  langchain top-${COMPARE_TOP} (${lcChunkIndices.length} ranked): [${formatList(lcTop)}]`)
  console.log(`  overlap: ${intersection.length}/${legacyTop.length} = ${(overlap * 100).toFixed(1)}%`)
  console.log(`  elapsed: ${elapsedSec}s`)

  const pass = overlap >= OVERLAP_TARGET
  console.log(`  ${pass ? "✅ PASS" : "❌ FAIL"} (target ≥ ${OVERLAP_TARGET * 100}%)`)

  return {
    query: question,
    pass,
    overlap,
    legacyTop,
    lcTop,
    legacyTotal: legacy.length,
    lcTotal: lcChunkIndices.length,
    elapsedSec,
  }
}

async function main() {
  let documentId = process.argv[2]
  const customQuery = process.argv[3]

  if (!documentId) {
    console.log("No documentId provided — auto-discovering from Pinecone…")
    const discovered = await discoverDocumentId()
    if (!discovered) {
      console.error(
        [
          "Could not auto-discover any document in Pinecone namespace.",
          "Pass one explicitly:",
          "  npm run smoke:retriever -- <documentId>",
          "  npm run smoke:retriever -- <documentId> \"自定义问题\"",
        ].join("\n")
      )
      process.exit(1)
    }
    documentId = discovered
    console.log(`  using documentId=${documentId}`)
  }

  const queries = customQuery
    ? [customQuery]
    : ["这个文档的主要内容是什么？", "有哪些关键的步骤？"]

  console.log(`\nSmoke test: documentId=${documentId}`)
  console.log(`Comparing top-${COMPARE_TOP} chunkIndex overlap (target ≥ ${OVERLAP_TARGET * 100}%)`)

  const results: CompareResult[] = []
  for (const q of queries) {
    results.push(await compare(documentId, q))
  }

  const allPass = results.every((r) => r.pass)
  console.log("\n--- Summary ---")
  for (const r of results) {
    console.log(
      `  ${r.pass ? "✅" : "❌"} "${r.query}"  overlap=${(r.overlap * 100).toFixed(1)}%  elapsed=${r.elapsedSec}s`
    )
  }
  console.log(`\n${allPass ? "✅ ALL PASS — Sprint 2 abstractions match legacy on this document." : "❌ FAILURES — investigate divergence before Sprint 3."}`)
  process.exit(allPass ? 0 : 1)
}

/**
 * Pull the first vector ID from Pinecone (no prefix), parse documentId out of
 * the `${documentId}_${chunkIndex}` format. Returns null if the namespace is
 * empty or the IDs don't follow the expected shape.
 */
async function discoverDocumentId(): Promise<string | null> {
  const client = new Pinecone({ apiKey: env.PINECONE_API_KEY, maxRetries: 0 })
  const ns = client.index(env.PINECONE_INDEX_NAME).namespace(env.PINECONE_NAMESPACE)
  try {
    const page = await ns.listPaginated({ limit: 50 })
    for (const v of page.vectors ?? []) {
      const id = v.id ?? ""
      const lastUnderscore = id.lastIndexOf("_")
      if (lastUnderscore <= 0) continue
      const chunkIndex = id.slice(lastUnderscore + 1)
      if (!/^\d+$/.test(chunkIndex)) continue
      const documentId = id.slice(0, lastUnderscore)
      // Skip auxiliary namespaces / entity vectors that may live alongside chunks.
      if (documentId.startsWith("entity_") || documentId.startsWith("rel_")) continue
      return documentId
    }
    return null
  } catch (err) {
    console.error("[discover] failed:", err instanceof Error ? err.message : err)
    return null
  }
}

main().catch((err) => {
  console.error("\nSmoke test errored:", err)
  process.exit(1)
})
