// Stub the secrets that lib/env.ts validates on import.
// These values are never used by tests because every external call is mocked
// or replaced via dependency injection (e.g. BailianEmbeddings.embedFn).
process.env.MINERU_API_TOKEN ??= "test-mineru-token"
process.env.BAILIAN_API_KEY ??= "test-bailian-key"
process.env.PINECONE_API_KEY ??= "test-pinecone-key"
process.env.PINECONE_INDEX_NAME ??= "test-index"
process.env.LLM_API_KEY ??= "test-llm-key"
