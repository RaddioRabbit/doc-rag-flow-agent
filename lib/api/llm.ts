import OpenAI from "openai"
import { env } from "@/lib/env"

const client = new OpenAI({
  apiKey: env.LLM_API_KEY,
  baseURL: env.LLM_BASE_URL,
  // Fail fast on upstream overloads; route-level handling decides whether to
  // surface a 503 or degrade gracefully.
  maxRetries: 0,
  timeout: env.LLM_REQUEST_TIMEOUT_MS,
})

export function isLLMOverloadError(err: unknown): boolean {
  const candidate = err as
    | {
        status?: number
        error?: { type?: string; message?: string }
        message?: string
        name?: string
      }
    | undefined
  const message = candidate?.message || candidate?.error?.message || ""
  const name = candidate?.name || ""

  return (
    candidate?.status === 429 ||
    candidate?.status === 529 ||
    candidate?.error?.type === "rate_limit_error" ||
    candidate?.error?.type === "overloaded_error" ||
    candidate?.error?.type === "timeout_error" ||
    /timeout/i.test(name) ||
    /abort/i.test(name) ||
    message.includes("429") ||
    /rate limit/i.test(message) ||
    /rate_limit/i.test(message) ||
    /resource_exhausted/i.test(message) ||
    /overloaded/i.test(message) ||
    /timed out/i.test(message) ||
    /timeout/i.test(message) ||
    /aborted/i.test(message)
  )
}

export interface LLMMessage {
  role: "user" | "assistant"
  content: string
}

export async function streamChat(
  messages: LLMMessage[],
  onDelta: (text: string) => void
): Promise<{ finishReason: string }> {
  const stream = await client.chat.completions.create({
    model: env.LLM_MODEL,
    max_tokens: 4096,
    messages,
    stream: true,
  })

  let finishReason = "stop"
  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content
    if (text) {
      onDelta(text)
    }
    if (chunk.choices[0]?.finish_reason) {
      finishReason = chunk.choices[0].finish_reason
    }
  }
  return { finishReason }
}

export { client }
