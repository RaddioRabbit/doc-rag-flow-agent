export type DocumentStatus = "uploaded" | "parsing" | "ready" | "failed"

export interface DocumentRecord {
  id: string
  fileName: string
  fileType: "pdf" | "doc" | "docx" | "md" | "txt"
  status: DocumentStatus
  storagePath?: string
  parsedPath?: string
  mineruTaskId?: string
  createdAt: Date
  updatedAt: Date
  errorMessage?: string
}

export interface Chunk {
  text: string
  headings: string[]
  imageUrls: string[]
  imageCaptions?: string[]
  pageNumber?: number
}

export interface PineconeMetadata {
  documentId: string
  chunkIndex: number
  text: string
  headings: string[]
  imageUrls?: string[]
  imageCaptions?: string[]
  pageNumber?: number
  isTableVisionChunk?: boolean
  isTermSummary?: boolean
}
