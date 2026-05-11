import { z } from "zod"

const envSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3011"),
  MINERU_API_TOKEN: z.string().min(1, "MINERU_API_TOKEN is required"),
  MINERU_API_URL: z.string().url().default("https://mineru.net/api/v4"),
  MINERU_MAX_POLL_ATTEMPTS: z.string().default("400"),
  MINERU_POLL_INTERVAL_MS: z.string().default("3000"),
  BAILIAN_API_KEY: z.string().min(1, "BAILIAN_API_KEY is required"),
  BAILIAN_EMBEDDING_MODEL: z.string().default("tongyi-embedding-vision-flash-2026-03-06"),
  BAILIAN_EMBEDDING_DIMENSION: z.string().default("768"),
  PINECONE_API_KEY: z.string().min(1, "PINECONE_API_KEY is required"),
  PINECONE_INDEX_NAME: z.string().min(1, "PINECONE_INDEX_NAME is required"),
  PINECONE_NAMESPACE: z.string().default("default"),
  PINECONE_CLOUD: z.string().optional(),
  PINECONE_REGION: z.string().optional(),
  LLM_API_KEY: z.string().min(1, "LLM_API_KEY is required"),
  LLM_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  LLM_MODEL: z.string().default("gpt-4o"),
  LLM_REQUEST_TIMEOUT_MS: z.string().default("10000"),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  // LangChain refactor (Sprint 1+) — feature flag and LangSmith tracing
  USE_LANGCHAIN_PIPELINE: z
    .enum(["true", "false"])
    .default("true")
    .describe(
      "Feature flag: when true (default after Sprint 5 cutover), the chat route runs only the LangGraph chain. Set to \"false\" to fall back to the legacy inline pipeline + shadow comparison."
    ),
  USE_LANGCHAIN_INGEST: z
    .enum(["true", "false"])
    .default("false")
    .describe("Feature flag: when true, run the LangChain loaders + ingest pipeline instead of the legacy saveMarkdownAndEmbed path"),
  LANGCHAIN_TRACING_V2: z.enum(["true", "false"]).default("false"),
  LANGCHAIN_API_KEY: z.string().optional(),
  LANGCHAIN_PROJECT: z.string().default("doc-rag-flow"),
  LANGCHAIN_ENDPOINT: z
    .string()
    .url()
    .default("https://api.smith.langchain.com"),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  const errors = parsed.error.issues.map((e: z.ZodIssue) => `  - ${e.path.join(".")}: ${e.message}`).join("\n")
  throw new Error(`Environment validation failed:\n${errors}`)
}

export const env = {
  ...parsed.data,
  BAILIAN_EMBEDDING_DIMENSION: Number(parsed.data.BAILIAN_EMBEDDING_DIMENSION),
  LLM_REQUEST_TIMEOUT_MS: Number(parsed.data.LLM_REQUEST_TIMEOUT_MS),
  MINERU_MAX_POLL_ATTEMPTS: Number(parsed.data.MINERU_MAX_POLL_ATTEMPTS),
  MINERU_POLL_INTERVAL_MS: Number(parsed.data.MINERU_POLL_INTERVAL_MS),
  USE_LANGCHAIN_PIPELINE: parsed.data.USE_LANGCHAIN_PIPELINE === "true",
  USE_LANGCHAIN_INGEST: parsed.data.USE_LANGCHAIN_INGEST === "true",
  LANGCHAIN_TRACING_V2: parsed.data.LANGCHAIN_TRACING_V2 === "true",
}

export type Env = typeof env

