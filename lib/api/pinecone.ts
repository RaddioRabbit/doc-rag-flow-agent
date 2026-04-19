import { Pinecone, RecordMetadata } from "@pinecone-database/pinecone"
import { env } from "@/lib/env"
import type { PineconeMetadata } from "./types"

let pineconeClient: Pinecone | null = null
let index: ReturnType<Pinecone["index"]> | null = null
const UPSERT_BATCH_SIZE = 50
const PINECONE_OPERATION_RETRIES = 10
const PINECONE_OPERATION_BASE_DELAY_MS = 1000
const PINECONE_OPERATION_MAX_DELAY_MS = 30000

function getIndex() {
  if (!pineconeClient) {
    pineconeClient = new Pinecone({
      apiKey: env.PINECONE_API_KEY,
      maxRetries: 0,
    })
  }
  if (!index) {
    index = pineconeClient.index(env.PINECONE_INDEX_NAME)
  }
  return index
}

export async function upsertVectors(
  vectors: { id: string; values: number[]; metadata: PineconeMetadata | RecordMetadata }[]
): Promise<void> {
  if (vectors.length === 0) return

  const expectedDimension = env.BAILIAN_EMBEDDING_DIMENSION
  const actualDimensions = new Set(vectors.map((vector) => vector.values.length))
  if (actualDimensions.size !== 1 || !actualDimensions.has(expectedDimension)) {
    throw new Error(
      `Embedding dimension mismatch: expected ${expectedDimension}, got ${[...actualDimensions].join(", ")}`
    )
  }

  const idx = getIndex()
  for (let start = 0; start < vectors.length; start += UPSERT_BATCH_SIZE) {
    const batch = vectors.slice(start, start + UPSERT_BATCH_SIZE)
    const batchIndex = Math.floor(start / UPSERT_BATCH_SIZE) + 1
    const batchTotal = Math.ceil(vectors.length / UPSERT_BATCH_SIZE)

    await retryPineconeOperation(
      async () => {
        await idx.namespace(env.PINECONE_NAMESPACE).upsert({
          records: batch.map((v) => ({
            id: v.id,
            values: v.values,
            metadata: v.metadata as unknown as RecordMetadata,
          })),
        })
      },
      {
        operation: `upsert batch ${batchIndex}/${batchTotal}`,
      }
    )
  }
}

export async function deleteVectorsByDocumentId(documentId: string): Promise<void> {
  const idx = getIndex()
  const ns = idx.namespace(env.PINECONE_NAMESPACE)

  // Serverless indexes do not support deleteMany with metadata filters.
  // We must list vector IDs by prefix and delete them explicitly.
  const ids: string[] = []
  let paginationToken: string | undefined

  do {
    const page = await retryPineconeOperation(
      () =>
        ns.listPaginated({
          prefix: `${documentId}_`,
          limit: 100,
          ...(paginationToken ? { paginationToken } : {}),
        }),
      { operation: `list vectors for document ${documentId}` }
    )

    if (page.vectors) {
      ids.push(...page.vectors.map((v) => v.id!))
    }
    paginationToken = page.pagination?.next
  } while (paginationToken)

  if (ids.length === 0) {
    return
  }

  await retryPineconeOperation(
    async () => ns.deleteMany({ ids }),
    { operation: "delete vectors by documentId" }
  )
}

export async function queryVectors(
  vector: number[],
  topK = 5,
  filter?: { documentId: string }
): Promise<
  {
    matches: {
      id: string
      score?: number
      metadata?: PineconeMetadata
    }[]
  }
> {
  const idx = getIndex()
  const result = await retryPineconeOperation(
    async () =>
      idx.namespace(env.PINECONE_NAMESPACE).query({
        vector,
        topK,
        includeMetadata: true,
        filter: filter ? { documentId: { $eq: filter.documentId } } : undefined,
      }),
    {
      operation: "query vectors",
    }
  )
  return {
    matches: (result.matches || []).map((m) => ({
      id: m.id,
      score: m.score,
      metadata: m.metadata as PineconeMetadata | undefined,
    })),
  }
}

export async function deleteVectorsByPrefixAndDocumentId(
  prefix: string,
  documentId: string
): Promise<void> {
  const idx = getIndex()
  const ns = idx.namespace(env.PINECONE_NAMESPACE)
  const ids: string[] = []
  let paginationToken: string | undefined

  do {
    const page = await retryPineconeOperation(
      () =>
        ns.listPaginated({
          prefix,
          limit: 100,
          ...(paginationToken ? { paginationToken } : {}),
        }),
      { operation: `list vectors with prefix ${prefix}` }
    )

    if (page.vectors) {
      ids.push(...page.vectors.map((v) => v.id!).filter(Boolean))
    }
    paginationToken = page.pagination?.next
  } while (paginationToken)

  if (ids.length === 0) return

  const matchingIds: string[] = []
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100)
    const result = await retryPineconeOperation(
      () => ns.fetch({ ids: batch }),
      { operation: `fetch metadata for prefix ${prefix}` }
    )
    for (const [id, record] of Object.entries(result.records || {})) {
      if (record.metadata?.documentId === documentId) {
        matchingIds.push(id)
      }
    }
  }

  if (matchingIds.length === 0) return

  await retryPineconeOperation(
    async () => ns.deleteMany({ ids: matchingIds }),
    { operation: `delete ${prefix} vectors for document ${documentId}` }
  )
}

export async function fetchVectorsByIds(ids: string[]): Promise<PineconeMetadata[]> {
  if (ids.length === 0) return []
  const idx = getIndex()
  const result = await retryPineconeOperation(
    async () =>
      idx.namespace(env.PINECONE_NAMESPACE).fetch({
        ids,
      }),
    {
      operation: "fetch vectors",
    }
  )
  return Object.values(result.records || {})
    .map((r) => r.metadata as PineconeMetadata | undefined)
    .filter((m): m is PineconeMetadata => !!m)
}

export async function fetchAllMetadataByDocumentId(
  documentId: string
): Promise<PineconeMetadata[]> {
  const idx = getIndex()
  const ns = idx.namespace(env.PINECONE_NAMESPACE)
  const ids: string[] = []
  let paginationToken: string | undefined

  do {
    const page = await retryPineconeOperation(
      () =>
        ns.listPaginated({
          prefix: `${documentId}_`,
          limit: 100,
          ...(paginationToken ? { paginationToken } : {}),
        }),
      { operation: `list vectors for document ${documentId}` }
    )

    if (page.vectors) {
      ids.push(...page.vectors.map((vector) => vector.id!).filter(Boolean))
    }
    paginationToken = page.pagination?.next
  } while (paginationToken)

  return fetchVectorsByIds(ids)
}

type RetryOptions = {
  retries?: number
  baseDelayMs?: number
  maxDelayMs?: number
  operation?: string
}

async function retryPineconeOperation<T>(operation: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const retries = options.retries ?? PINECONE_OPERATION_RETRIES
  const baseDelayMs = options.baseDelayMs ?? PINECONE_OPERATION_BASE_DELAY_MS
  const maxDelayMs = options.maxDelayMs ?? PINECONE_OPERATION_MAX_DELAY_MS
  let lastError: unknown

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await operation()
    } catch (error: unknown) {
      lastError = error
      if (!isRetryablePineconeError(error) || attempt === retries - 1) {
        break
      }
      if (error instanceof Error) {
        console.warn(
          `[pinecone] retrying ${options.operation || "operation"} after attempt ${attempt + 1}/${retries}: ${error.message}`
        )
      }
      await sleep(calculateBackoffDelay(attempt, baseDelayMs, maxDelayMs))
    }
  }

  if (lastError instanceof Error) {
    throw annotatePineconeError(lastError, options.operation)
  }

  throw new Error(options.operation ? `Pinecone ${options.operation} failed` : "Pinecone request failed")
}

function isRetryablePineconeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false

  if (
    error.name === "PineconeConnectionError" ||
    error.name === "PineconeUnavailableError" ||
    error.name === "PineconeInternalServerError"
  ) {
    return true
  }

  const status = (error as Error & { status?: number }).status
  if (typeof status === "number" && status >= 500) {
    return true
  }

  const message = error.message.toLowerCase()
  if (
    message.includes("failed to reach pinecone") ||
    message.includes("econnreset") ||
    message.includes("econnrefused") ||
    message.includes("fetch failed") ||
    message.includes("timeout") ||
    message.includes("temporarily unavailable") ||
    message.includes("service unavailable") ||
    message.includes("connection error") ||
    message.includes("rate limit")
  ) {
    return true
  }

  const causeMessage =
    typeof (error as Error & { cause?: unknown }).cause === "object" &&
    (error as Error & { cause?: { message?: string } }).cause?.message
      ? (error as Error & { cause?: { message?: string } }).cause?.message?.toLowerCase()
      : ""

  return Boolean(
    causeMessage &&
      (causeMessage.includes("econnreset") ||
        causeMessage.includes("econnrefused") ||
        causeMessage.includes("fetch failed") ||
        causeMessage.includes("timeout") ||
        causeMessage.includes("temporarily unavailable") ||
        causeMessage.includes("service unavailable"))
  )
}

function calculateBackoffDelay(attempt: number, baseDelayMs: number, maxDelayMs: number) {
  return Math.min(maxDelayMs, baseDelayMs * 2 ** attempt)
}

function annotatePineconeError(error: Error, operation?: string): Error {
  if (!operation) {
    return error
  }

  const wrapped = new Error(`Pinecone ${operation} failed: ${error.message}`, { cause: error }) as Error & {
    cause?: unknown
  }
  return wrapped
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
