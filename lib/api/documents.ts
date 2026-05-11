import { env } from "@/lib/env"
import type { DocumentRecord, DocumentStatus } from "./types"
import {
  createDocument as createDocumentInDb,
  getDocumentById as getDocumentFromDb,
  updateDocument as updateDocumentInDb,
  listDocuments as listDocumentsFromDb,
  getDocumentStoragePaths,
} from "@/lib/supabase/repositories/documentRepository"
import {
  getPublicUrl as getStoragePublicUrl,
  getOriginalFilePath,
  getParsedImagePath,
} from "@/lib/supabase/storage"

// In-memory document cache layer
const documents = new Map<string, DocumentRecord>()

function dbToRecord(doc: {
  id: string
  filename: string
  file_type: string
  status: string
  storage_path?: string | null
  parsed_path?: string | null
  mineru_task_id?: string | null
  error_message?: string | null
  created_at: string
  updated_at: string
}): DocumentRecord {
  return {
    id: doc.id,
    fileName: doc.filename,
    fileType: doc.file_type as DocumentRecord["fileType"],
    status: doc.status as DocumentStatus,
    storagePath: doc.storage_path || undefined,
    parsedPath: doc.parsed_path || undefined,
    mineruTaskId: doc.mineru_task_id || undefined,
    errorMessage: doc.error_message || undefined,
    createdAt: new Date(doc.created_at),
    updatedAt: new Date(doc.updated_at),
  }
}

export async function createDocument(
  id: string,
  fileName: string,
  fileType: DocumentRecord["fileType"],
  storagePath?: string,
  userId?: string
): Promise<DocumentRecord> {
  const doc: DocumentRecord = {
    id,
    fileName,
    fileType,
    status: "uploaded",
    storagePath,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  documents.set(id, doc)

  try {
    await createDocumentInDb({
      id,
      user_id: userId,
      filename: fileName,
      file_type: fileType,
      status: "uploaded",
      storage_path: storagePath,
    })
  } catch (err) {
    documents.delete(id)
    throw err
  }

  return doc
}

export function getDocument(id: string): DocumentRecord | undefined {
  const cached = documents.get(id)
  if (cached) return cached

  // Lazy-load from Supabase is handled via async helper; here we only return sync cache.
  // For serverless environments, callers that need fresh data should use loadDocumentFromDb.
  return undefined
}

export async function loadDocumentFromDb(
  id: string,
  options?: { forceRefresh?: boolean }
): Promise<DocumentRecord | undefined> {
  const cached = documents.get(id)
  if (cached && !options?.forceRefresh) return cached

  try {
    const dbDoc = await getDocumentFromDb(id)
    if (dbDoc) {
      const record = dbToRecord(dbDoc)
      documents.set(id, record)
      return record
    }
  } catch (err) {
    console.warn("[documents] failed to lazy-load from Supabase:", err)
  }
  return undefined
}

export async function loadDocumentStoragePaths(id: string): Promise<{ storagePath?: string; parsedPath?: string } | undefined> {
  try {
    const paths = await getDocumentStoragePaths(id)
    if (paths) {
      return {
        storagePath: paths.storage_path || undefined,
        parsedPath: paths.parsed_path || undefined,
      }
    }
  } catch (err) {
    console.warn("[documents] failed to load storage paths:", err)
  }
  return undefined
}

export function updateDocumentStatus(
  id: string,
  status: DocumentStatus,
  updates?: Partial<Omit<DocumentRecord, "id" | "status">>
): DocumentRecord | undefined {
  const doc = documents.get(id)
  if (doc) {
    doc.status = status
    doc.updatedAt = new Date()
    if (updates) {
      Object.assign(doc, updates)
    }
    documents.set(id, doc)
  }

  // Async write to Supabase
  const dbUpdates: Record<string, unknown> = { status }
  if (updates && "fileName" in updates) dbUpdates.filename = updates.fileName ?? null
  if (updates && "fileType" in updates) dbUpdates.file_type = updates.fileType ?? null
  if (updates && "errorMessage" in updates) dbUpdates.error_message = updates.errorMessage ?? null
  if (updates && "storagePath" in updates) dbUpdates.storage_path = updates.storagePath ?? null
  if (updates && "parsedPath" in updates) dbUpdates.parsed_path = updates.parsedPath ?? null
  if (updates && "mineruTaskId" in updates) dbUpdates.mineru_task_id = updates.mineruTaskId ?? null
  if (status === "ready") dbUpdates.parsed_at = new Date().toISOString()

  updateDocumentInDb(id, dbUpdates).catch((err) => {
    console.error("[documents] failed to persist update to Supabase:", err)
  })

  return doc
}

export async function listDocuments(options?: Parameters<typeof listDocumentsFromDb>[0]) {
  return listDocumentsFromDb(options)
}

// Legacy local path helpers - kept for compatibility but should not be used for persistent storage
export function getDocumentPath(documentId: string): string {
  return `/tmp/${documentId}`
}

export function getFilePath(documentId: string, fileName: string): string {
  return `${getDocumentPath(documentId)}/${fileName}`
}

export function getPublicImageUrl(documentId: string, imagePath: string): string {
  const clean = imagePath.replace(/^\/+/, "").replace(/^images\//, "")
  try {
    return getStoragePublicUrl(getParsedImagePath(documentId, clean))
  } catch {
    // Fallback to local API if Supabase is not configured
    return `/api/extracted/${documentId}/images/${clean}`
  }
}

export function getOriginalFilePublicUrl(documentId: string, fileName: string): string {
  try {
    return getStoragePublicUrl(getOriginalFilePath(documentId, fileName))
  } catch {
    return `${env.NEXT_PUBLIC_APP_URL}/api/files/${documentId}/${encodeURIComponent(fileName)}`
  }
}
