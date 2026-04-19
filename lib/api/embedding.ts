import { env } from "@/lib/env"

const BAILIAN_EMBEDDING_URL =
  "https://dashscope.aliyuncs.com/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding"

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []

  const batchSize = 20
  const results: number[][] = []

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize)
    const batchResults = await embedBatch(batch)
    results.push(...batchResults)

    // Delay between batches to avoid rate-limit bursts
    if (i + batchSize < texts.length) {
      await sleep(800)
    }
  }

  return results
}

async function embedBatch(texts: string[]): Promise<number[][]> {
  const res = await fetchWithRetry(BAILIAN_EMBEDDING_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.BAILIAN_API_KEY}`,
    },
    body: JSON.stringify({
      model: env.BAILIAN_EMBEDDING_MODEL,
      input: {
        contents: texts.map((text) => ({ text })),
      },
    }),
  })

  if (!res.ok) {
    const err = await res.text().catch(() => "")
    throw new Error(`Bailian embedding failed: ${res.status} ${err}`)
  }

  const json = (await res.json()) as {
    output?: { embeddings?: { embedding: number[] }[] }
  }

  const embeddings = json.output?.embeddings
  if (!embeddings || embeddings.length !== texts.length) {
    throw new Error(`Bailian batch embedding returned unexpected result count`)
  }

  for (let i = 0; i < embeddings.length; i++) {
    const values = embeddings[i]?.embedding
    if (!values || values.length !== env.BAILIAN_EMBEDDING_DIMENSION) {
      throw new Error(
        `Bailian embedding dimension ${values?.length ?? 0} does not match configured dimension ${env.BAILIAN_EMBEDDING_DIMENSION}`
      )
    }
  }

  return embeddings.map((e) => e.embedding)
}

async function fetchWithRetry(
  input: string,
  init: RequestInit,
  retries = 5
): Promise<Response> {
  let lastError: unknown

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(input, init)

      // Retry on 429 or >=500 status codes
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`Bailian embedding request failed: ${res.status}`)
        if (attempt < retries - 1) {
          const retryAfter = res.headers.get("Retry-After")
          const delayMs = retryAfter
            ? Math.max(1000, Number(retryAfter) * 1000)
            : Math.min(1000 * 2 ** attempt, 30000)
          // Add jitter to avoid thundering herd
          const jitter = Math.floor(Math.random() * 1000)
          await sleep(delayMs + jitter)
        }
        continue
      }

      return res
    } catch (error: unknown) {
      lastError = error
      if (attempt < retries - 1) {
        const delayMs = Math.min(1000 * 2 ** attempt, 30000)
        const jitter = Math.floor(Math.random() * 1000)
        await sleep(delayMs + jitter)
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Bailian embedding request failed")
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
