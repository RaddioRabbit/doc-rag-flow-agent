import { Pinecone } from "@pinecone-database/pinecone"
import { PineconeStore } from "@langchain/pinecone"
import type { EmbeddingsInterface } from "@langchain/core/embeddings"
import { env } from "@/lib/env"
import { BailianEmbeddings } from "@/lib/langchain/embeddings/bailian"

let cachedClient: Pinecone | null = null

function getClient(): Pinecone {
  if (!cachedClient) {
    cachedClient = new Pinecone({
      apiKey: env.PINECONE_API_KEY,
      maxRetries: 0,
    })
  }
  return cachedClient
}

export interface DocumentVectorStoreOptions {
  embeddings?: EmbeddingsInterface
  namespace?: string
}

/**
 * Returns a LangChain PineconeStore bound to the configured chunk namespace
 * (default: env.PINECONE_NAMESPACE). Uses BailianEmbeddings unless overridden.
 *
 * Coexists with the legacy lib/api/pinecone.ts helpers — both target the
 * same index/namespace, so vectors written by either layer are mutually
 * readable. Migrate call sites incrementally.
 */
export async function getDocumentVectorStore(
  options: DocumentVectorStoreOptions = {}
): Promise<PineconeStore> {
  const embeddings = options.embeddings ?? new BailianEmbeddings()
  const namespace = options.namespace ?? env.PINECONE_NAMESPACE
  const pineconeIndex = getClient().index(env.PINECONE_INDEX_NAME)

  return PineconeStore.fromExistingIndex(embeddings, {
    pineconeIndex,
    namespace,
    textKey: "text",
  })
}

/**
 * Returns a LangChain PineconeStore bound to the entities namespace used by
 * the in-memory knowledge graph (lib/graph/index.ts). Sprint 2 will wire
 * this into the rerank path.
 */
export async function getEntityVectorStore(
  options: DocumentVectorStoreOptions = {}
): Promise<PineconeStore> {
  return getDocumentVectorStore({
    ...options,
    namespace: options.namespace ?? "entities",
  })
}
