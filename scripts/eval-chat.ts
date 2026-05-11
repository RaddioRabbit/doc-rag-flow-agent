/**
 * Sprint 5 eval harness — regression test for the LangGraph chat pipeline.
 *
 * For each eval case, runs `runChatGraph` end-to-end and checks:
 *   - the assembled context is non-empty
 *   - every `expectedSubstring` appears in the assembled `contextText`
 *   - the top finalChunks cover at least `chunkOverlapTarget` of `expectedChunkIndices`
 *
 * Optional `--compare-legacy` flag also runs the legacy retriever (same code
 * path the smoke test uses) and reports top-15 chunkIndex overlap so you can
 * watch for drift as we approach the cutover (Sprint 5 task #32).
 *
 * Usage:
 *   tsx --env-file=.env.local scripts/eval-chat.ts                         # auto-discover docId, run defaults
 *   tsx --env-file=.env.local scripts/eval-chat.ts --cases=path/to.json    # custom case file
 *   tsx --env-file=.env.local scripts/eval-chat.ts --compare-legacy        # also report legacy overlap
 *   tsx --env-file=.env.local scripts/eval-chat.ts --documentId=<id>       # restrict auto-cases to one doc
 *
 * Eval-case JSON shape (any field except `question` is optional):
 *   [
 *     {
 *       "documentId": "abc123",
 *       "question": "这个文档的主要内容是什么？",
 *       "intent": "normal",                                      // optional, defaults to auto-classification
 *       "expectedSubstrings": ["公园绿地", "城市绿地系统"],         // optional
 *       "expectedChunkIndices": [0, 4, 17],                        // optional
 *       "chunkOverlapTarget": 0.6                                  // optional, defaults to 0.5
 *     }
 *   ]
 *
 * Required env (validated by lib/env.ts on import):
 *   - BAILIAN_API_KEY, PINECONE_API_KEY, PINECONE_INDEX_NAME (live calls)
 *   - MINERU_API_TOKEN, LLM_API_KEY (validation-only — any non-empty value)
 *
 * Optional env (turns on LangSmith span emission for the runs):
 *   - LANGCHAIN_TRACING_V2=true, LANGCHAIN_API_KEY=..., LANGCHAIN_PROJECT=...
 */

import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

import { Pinecone } from "@pinecone-database/pinecone"

import { runChatGraph, type QueryIntent } from "../lib/langchain/graphs/chat_graph"
import { shouldUseBroadRecall } from "../lib/chat/queryIntent"
import { embedTexts } from "../lib/api/embedding"
import { queryVectors, fetchVectorsByIds } from "../lib/api/pinecone"
import { rerankChunks, type RankedChunk } from "../lib/reranking"
import type { PineconeMetadata } from "../lib/api/types"
import { env } from "../lib/env"

const DEFAULT_CASES_PATH = "scripts/eval-cases.json"
const DEFAULT_CHUNK_OVERLAP_TARGET = 0.5
const COMPARE_TOP = 15

interface EvalCase {
  documentId: string
  question: string
  intent?: QueryIntent
  expectedSubstrings?: string[]
  expectedChunkIndices?: number[]
  chunkOverlapTarget?: number
}

interface CaseResult {
  case: EvalCase
  pass: boolean
  errors: string[]
  graphChunkIndices: number[]
  contextLength: number
  legacyOverlap?: number
  legacyChunkIndices?: number[]
  elapsedSec: string
}

function parseFlags(argv: string[]): {
  casesPath: string
  compareLegacy: boolean
  documentIdFilter?: string
} {
  let casesPath = DEFAULT_CASES_PATH
  let compareLegacy = false
  let documentIdFilter: string | undefined

  for (const arg of argv.slice(2)) {
    if (arg.startsWith("--cases=")) casesPath = arg.slice("--cases=".length)
    else if (arg === "--compare-legacy") compareLegacy = true
    else if (arg.startsWith("--documentId="))
      documentIdFilter = arg.slice("--documentId=".length)
  }
  return { casesPath, compareLegacy, documentIdFilter }
}

async function loadCases(
  casesPath: string,
  documentIdFilter?: string
): Promise<EvalCase[]> {
  const absolutePath = resolve(process.cwd(), casesPath)

  if (existsSync(absolutePath)) {
    console.log(`Loading eval cases from ${casesPath}`)
    const raw = readFileSync(absolutePath, "utf-8")
    const parsed = JSON.parse(raw) as EvalCase[]
    if (!Array.isArray(parsed)) {
      throw new Error(`${casesPath} must contain a JSON array of eval cases`)
    }
    return documentIdFilter
      ? parsed.filter((c) => c.documentId === documentIdFilter)
      : parsed
  }

  console.log(
    `No ${casesPath} found — falling back to auto-discovered defaults.`
  )
  const documentId = documentIdFilter ?? (await discoverDocumentId())
  if (!documentId) {
    throw new Error(
      [
        "Could not auto-discover any documentId from Pinecone.",
        "Either index a document or provide eval cases via --cases=<path>.",
      ].join("\n")
    )
  }
  console.log(`  using auto-discovered documentId=${documentId}`)
  return [
    {
      documentId,
      question: "这个文档的主要内容是什么？",
    },
    {
      documentId,
      question: "有哪些关键的步骤？",
    },
  ]
}

async function runLegacyRetrieval(
  documentId: string,
  question: string,
  intent: QueryIntent
): Promise<RankedChunk[]> {
  const isEnum = intent === "enumeration"
  const [emb] = await embedTexts([question])
  const TOP_K = isEnum ? 80 : 30
  const neighborWindow = isEnum ? 3 : 2
  const MAX_NEIGHBOR = isEnum ? 60 : 20
  const MAX_CONTEXT = isEnum ? 140 : 50

  const { matches } = await queryVectors(emb, TOP_K, { documentId })

  const relatedIndices = new Set<number>()
  const matchIds = new Set<string>()
  for (const m of matches) {
    matchIds.add(m.id)
    if (m.metadata?.chunkIndex !== undefined) {
      relatedIndices.add(m.metadata.chunkIndex)
      for (let off = 1; off <= neighborWindow; off++) {
        if (m.metadata.chunkIndex - off >= 0)
          relatedIndices.add(m.metadata.chunkIndex - off)
        relatedIndices.add(m.metadata.chunkIndex + off)
      }
    }
  }
  const extraIds = Array.from(relatedIndices)
    .map((i) => `${documentId}_${i}`)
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
  const initial: { id: string; score: number; metadata: PineconeMetadata }[] = []
  let neighbors = 0
  for (const m of prioritized) {
    if (!m.metadata) continue
    if (seen.has(m.id)) continue
    if (!m.isOriginal) {
      if (neighbors >= MAX_NEIGHBOR) continue
      neighbors++
    }
    seen.add(m.id)
    initial.push({ id: m.id, score: m.score ?? 0, metadata: m.metadata })
    if (initial.length >= MAX_CONTEXT) break
  }
  return rerankChunks(initial, {
    query: question,
    documentId,
    queryEmbedding: emb,
    maxChunks: isEnum ? 60 : 30,
    isEnumerationQuery: isEnum,
    skipGraphAugmentation: isEnum,
  })
}

async function evaluateOne(
  c: EvalCase,
  compareLegacy: boolean
): Promise<CaseResult> {
  const intent: QueryIntent =
    c.intent ?? (shouldUseBroadRecall(c.question) ? "enumeration" : "normal")
  const target = c.chunkOverlapTarget ?? DEFAULT_CHUNK_OVERLAP_TARGET
  const errors: string[] = []
  const t0 = Date.now()

  const graphState = await runChatGraph({
    documentId: c.documentId,
    question: c.question,
    intent,
  })

  const graphChunkIndices = graphState.finalChunks.map(
    (chunk) => chunk.metadata.chunkIndex
  )

  if (graphState.contextText.length === 0) {
    errors.push("contextText is empty")
  }

  for (const expected of c.expectedSubstrings ?? []) {
    if (!graphState.contextText.includes(expected)) {
      errors.push(`expected substring not in contextText: "${expected}"`)
    }
  }

  let legacyOverlap: number | undefined
  let legacyChunkIndices: number[] | undefined
  if (compareLegacy) {
    const legacy = await runLegacyRetrieval(c.documentId, c.question, intent)
    legacyChunkIndices = legacy
      .slice(0, COMPARE_TOP)
      .map((chunk) => chunk.metadata.chunkIndex)
    const graphTop = new Set(graphChunkIndices.slice(0, COMPARE_TOP))
    const overlap = legacyChunkIndices.filter((i) => graphTop.has(i))
    legacyOverlap =
      legacyChunkIndices.length === 0
        ? 0
        : overlap.length / legacyChunkIndices.length
  }

  if (c.expectedChunkIndices && c.expectedChunkIndices.length > 0) {
    const graphSet = new Set(graphChunkIndices)
    const hit = c.expectedChunkIndices.filter((i) => graphSet.has(i))
    const ratio = hit.length / c.expectedChunkIndices.length
    if (ratio < target) {
      errors.push(
        `expectedChunkIndices coverage ${(ratio * 100).toFixed(1)}% < target ${(
          target * 100
        ).toFixed(1)}% (matched ${hit.length}/${c.expectedChunkIndices.length})`
      )
    }
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1)
  return {
    case: c,
    pass: errors.length === 0,
    errors,
    graphChunkIndices,
    contextLength: graphState.contextText.length,
    legacyOverlap,
    legacyChunkIndices,
    elapsedSec,
  }
}

function logResult(r: CaseResult, compareLegacy: boolean): void {
  const intent =
    r.case.intent ??
    (shouldUseBroadRecall(r.case.question) ? "enumeration" : "normal")
  console.log(
    `\n=== ${r.case.documentId}  "${r.case.question}"  [${intent}] ===`
  )
  console.log(
    `  graph     finalChunks (${r.graphChunkIndices.length}): [${r.graphChunkIndices
      .slice(0, COMPARE_TOP)
      .join(", ")}]`
  )
  console.log(`  context length: ${r.contextLength} chars`)
  if (compareLegacy && r.legacyChunkIndices) {
    console.log(
      `  legacy    top-${COMPARE_TOP}: [${r.legacyChunkIndices.join(", ")}]`
    )
    if (r.legacyOverlap !== undefined) {
      console.log(`  overlap: ${(r.legacyOverlap * 100).toFixed(1)}%`)
    }
  }
  console.log(`  elapsed: ${r.elapsedSec}s`)
  if (r.pass) {
    console.log(`  ✅ PASS`)
  } else {
    console.log(`  ❌ FAIL`)
    for (const e of r.errors) console.log(`    - ${e}`)
  }
}

async function discoverDocumentId(): Promise<string | null> {
  const client = new Pinecone({
    apiKey: env.PINECONE_API_KEY,
    maxRetries: 0,
  })
  const ns = client
    .index(env.PINECONE_INDEX_NAME)
    .namespace(env.PINECONE_NAMESPACE)
  try {
    const page = await ns.listPaginated({ limit: 50 })
    for (const v of page.vectors ?? []) {
      const id = v.id ?? ""
      const lastUnderscore = id.lastIndexOf("_")
      if (lastUnderscore <= 0) continue
      const chunkIndex = id.slice(lastUnderscore + 1)
      if (!/^\d+$/.test(chunkIndex)) continue
      const documentId = id.slice(0, lastUnderscore)
      if (documentId.startsWith("entity_") || documentId.startsWith("rel_"))
        continue
      return documentId
    }
    return null
  } catch (err) {
    console.error(
      "[discover] failed:",
      err instanceof Error ? err.message : err
    )
    return null
  }
}

async function main(): Promise<void> {
  const { casesPath, compareLegacy, documentIdFilter } = parseFlags(
    process.argv
  )
  const cases = await loadCases(casesPath, documentIdFilter)

  if (cases.length === 0) {
    console.error("No eval cases to run.")
    process.exit(1)
  }

  console.log(
    `\nRunning ${cases.length} eval case(s)${
      compareLegacy ? " with legacy comparison" : ""
    }${
      env.LANGCHAIN_TRACING_V2
        ? ` (LangSmith tracing → project=${env.LANGCHAIN_PROJECT})`
        : ""
    }`
  )

  const results: CaseResult[] = []
  for (const c of cases) {
    try {
      const r = await evaluateOne(c, compareLegacy)
      results.push(r)
      logResult(r, compareLegacy)
    } catch (err) {
      console.error(
        `\n❌ ${c.documentId} "${c.question}" — runtime error:`,
        err instanceof Error ? err.message : err
      )
      results.push({
        case: c,
        pass: false,
        errors: [err instanceof Error ? err.message : String(err)],
        graphChunkIndices: [],
        contextLength: 0,
        elapsedSec: "n/a",
      })
    }
  }

  const passed = results.filter((r) => r.pass).length
  const failed = results.length - passed
  console.log("\n--- Summary ---")
  for (const r of results) {
    console.log(
      `  ${r.pass ? "✅" : "❌"} ${r.case.documentId}  "${r.case.question}"${
        compareLegacy && r.legacyOverlap !== undefined
          ? `  legacy-overlap=${(r.legacyOverlap * 100).toFixed(1)}%`
          : ""
      }`
    )
  }
  console.log(`\n${passed}/${results.length} passed, ${failed} failed.`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error("\nEval harness errored:", err)
  process.exit(1)
})
