import { Embeddings, type EmbeddingsParams } from "@langchain/core/embeddings"
import { embedTexts as defaultEmbedTexts } from "@/lib/api/embedding"
import { env } from "@/lib/env"

export interface BailianEmbeddingsParams extends EmbeddingsParams {
  model?: string
  dimension?: number
  // Injected for testing — defaults to the rate-limited embedTexts() in lib/api/embedding.ts
  embedFn?: (texts: string[]) => Promise<number[][]>
}

/**
 * LangChain-compatible adapter over Bailian (阿里云百炼) multimodal embeddings.
 * Delegates to lib/api/embedding.ts:embedTexts to preserve the manual batching
 * (size 20) and 800ms inter-batch delay that the Bailian API requires.
 */
export class BailianEmbeddings extends Embeddings {
  readonly model: string
  readonly dimension: number
  private readonly embedFn: (texts: string[]) => Promise<number[][]>

  constructor(params: BailianEmbeddingsParams = {}) {
    super(params)
    this.model = params.model ?? env.BAILIAN_EMBEDDING_MODEL
    this.dimension = params.dimension ?? env.BAILIAN_EMBEDDING_DIMENSION
    this.embedFn = params.embedFn ?? defaultEmbedTexts
  }

  async embedDocuments(documents: string[]): Promise<number[][]> {
    if (documents.length === 0) return []
    return this.embedFn(documents)
  }

  async embedQuery(document: string): Promise<number[]> {
    const [vector] = await this.embedFn([document])
    if (!vector) {
      throw new Error("BailianEmbeddings.embedQuery returned no vector")
    }
    return vector
  }
}
