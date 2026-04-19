import { supabaseServer, isSupabaseEnabled, withRepoRetry } from "./server"

const DEFAULT_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "documents"

function getBucket() {
  if (!isSupabaseEnabled() || !supabaseServer) {
    throw new Error("Supabase is not enabled")
  }
  return supabaseServer.storage.from(DEFAULT_BUCKET)
}

export function getStoragePath(documentId: string, ...segments: string[]) {
  return `${documentId}/${segments.join("/")}`
}

export function getOriginalFilePath(documentId: string, fileName: string) {
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : ""
  return getStoragePath(documentId, "original", `original${ext}`)
}

export function getParsedFilePath(documentId: string, fileName: string) {
  return getStoragePath(documentId, "parsed", fileName)
}

export function getParsedImagePath(documentId: string, imageName: string) {
  return getStoragePath(documentId, "parsed", "images", imageName)
}

export function getPublicUrl(path: string) {
  if (!isSupabaseEnabled() || !supabaseServer) {
    throw new Error("Supabase is not enabled")
  }
  const { data } = supabaseServer.storage.from(DEFAULT_BUCKET).getPublicUrl(path)
  return data.publicUrl
}

export async function uploadFile(path: string, buffer: Buffer, contentType?: string) {
  const bucket = getBucket()
  const { data, error } = await withRepoRetry(() =>
    bucket.upload(path, buffer, {
      contentType,
      upsert: true,
    })
  )
  if (error) {
    console.error("[storage] upload error:", error)
    throw error
  }
  return data
}

export async function downloadFile(path: string): Promise<Buffer> {
  const bucket = getBucket()
  const { data, error } = await withRepoRetry(() => bucket.download(path))
  if (error) {
    console.error("[storage] download error:", error)
    throw error
  }
  return Buffer.from(await data.arrayBuffer())
}

export async function deleteFiles(paths: string[]) {
  if (paths.length === 0) return
  const bucket = getBucket()
  const { error } = await withRepoRetry(() => bucket.remove(paths))
  if (error) {
    console.error("[storage] delete error:", error)
    throw error
  }
}

export async function deletePrefix(prefix: string) {
  const bucket = getBucket()
  const { data: listData, error: listError } = await withRepoRetry(() =>
    bucket.list(prefix, { limit: 1000 })
  )
  if (listError) {
    console.error("[storage] list error:", listError)
    throw listError
  }
  if (!listData || listData.length === 0) return
  const paths = listData.map((item) => `${prefix}${item.name}`)
  await deleteFiles(paths)
}

export async function listFiles(prefix: string) {
  const bucket = getBucket()
  const { data, error } = await withRepoRetry(() =>
    bucket.list(prefix, { limit: 1000 })
  )
  if (error) {
    console.error("[storage] list error:", error)
    throw error
  }
  return data || []
}

export async function uploadDirectory(documentId: string, localDir: string, remotePrefix: string) {
  const { readdir, stat, readFile } = await import("fs/promises")
  const path = await import("path")

  const files = await readdir(localDir)
  for (const file of files) {
    const localPath = path.join(localDir, file)
    const s = await stat(localPath)
    if (s.isFile()) {
      const buffer = await readFile(localPath)
      const remotePath = getStoragePath(documentId, remotePrefix, file)
      await uploadFile(remotePath, buffer)
    }
  }
}

export async function createSignedUrl(path: string, expiresInSeconds = 1800) {
  const bucket = getBucket()
  const { data, error } = await withRepoRetry(() => bucket.createSignedUrl(path, expiresInSeconds))
  if (error) {
    console.error("[storage] signed url error:", error)
    throw error
  }
  return data.signedUrl
}
