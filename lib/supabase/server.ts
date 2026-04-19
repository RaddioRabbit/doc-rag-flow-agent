import { createClient } from "@supabase/supabase-js"

const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !key) {
  console.warn("[supabase] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set. Supabase features will be disabled.")
}

const FETCH_TIMEOUT_MS = 30000

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(input, {
      ...(init || {}),
      signal: controller.signal,
    })
    return res
  } finally {
    clearTimeout(timeoutId)
  }
}

export const supabaseServer = url && key ? createClient(url, key, {
  global: { fetch: fetchWithTimeout as any },
}) : null

export function isSupabaseEnabled() {
  return !!supabaseServer
}

const REPO_NETWORK_RETRY_DELAYS_MS = [1000, 2000]

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const message = err.message || ""
  return (
    message.includes("ConnectTimeoutError") ||
    message.includes("fetch failed") ||
    message.includes("UND_ERR_CONNECT_TIMEOUT") ||
    message.includes("ECONNRESET") ||
    message.includes("ETIMEDOUT") ||
    message.includes("ECONNREFUSED") ||
    message.includes("abort") ||
    message.includes("AbortError")
  )
}

export async function withRepoRetry<T>(fn: () => PromiseLike<T>): Promise<T> {
  let lastError: unknown
  for (let i = 0; i <= REPO_NETWORK_RETRY_DELAYS_MS.length; i++) {
    try {
      return await fn()
    } catch (err: unknown) {
      lastError = err
      if (!isNetworkError(err)) break
      if (i === REPO_NETWORK_RETRY_DELAYS_MS.length) break
      await new Promise((r) => setTimeout(r, REPO_NETWORK_RETRY_DELAYS_MS[i]))
    }
  }
  throw lastError
}
