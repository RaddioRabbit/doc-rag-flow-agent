import { supabaseServer, isSupabaseEnabled, withRepoRetry } from "../server"

export interface DbDocument {
  id: string
  user_id: string | null
  filename: string
  file_type: string
  status: string
  storage_path: string | null
  parsed_path: string | null
  mineru_task_id: string | null
  error_message: string | null
  parsed_at: string | null
  created_at: string
  updated_at: string
  last_accessed_at: string | null
  chunk_count: number | null
  is_deleted: boolean
}

export async function listDocuments(options?: { page?: number; limit?: number; sort?: string; order?: "asc" | "desc"; userId?: string }) {
  if (!isSupabaseEnabled()) {
    return { data: [], pagination: { page: 1, limit: 20, total: 0 } }
  }
  const page = options?.page ?? 1
  const limit = options?.limit ?? 20
  const sort = options?.sort ?? "updated_at"
  const order = options?.order ?? "desc"
  const userId = options?.userId

  const from = (page - 1) * limit
  const to = from + limit - 1

  let query = supabaseServer!
    .from("documents")
    .select("*", { count: "exact" })
    .eq("is_deleted", false)

  if (userId) {
    query = query.eq("user_id", userId)
  }

  const { data, error, count } = await withRepoRetry(() =>
    query
      .order(sort, { ascending: order === "asc" })
      .range(from, to)
  )

  if (error) {
    console.error("[documentRepository] list error:", error)
    throw error
  }

  return {
    data: (data || []) as DbDocument[],
    pagination: { page, limit, total: count || 0 },
  }
}

export async function getDocumentById(id: string): Promise<DbDocument | null> {
  if (!isSupabaseEnabled()) return null
  const { data, error } = await supabaseServer!
    .from("documents")
    .select("*")
    .eq("id", id)
    .eq("is_deleted", false)
    .single()

  if (error) {
    if (error.code === "PGRST116") return null
    console.error("[documentRepository] get error:", error)
    throw error
  }
  return data as DbDocument | null
}

export async function createDocument(doc: {
  id: string
  user_id?: string
  filename: string
  file_type: string
  status?: string
  storage_path?: string
}) {
  if (!isSupabaseEnabled()) return
  const { error } = await withRepoRetry(() =>
    supabaseServer!.from("documents").insert({
      id: doc.id,
      user_id: doc.user_id || null,
      filename: doc.filename,
      file_type: doc.file_type,
      status: doc.status || "uploaded",
      storage_path: doc.storage_path || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
  )
  if (error) {
    console.error("[documentRepository] create error:", error)
    throw error
  }
}

export async function updateDocument(
  id: string,
  updates: Partial<Omit<DbDocument, "id">>
) {
  if (!isSupabaseEnabled()) return
  const { error } = await withRepoRetry(() =>
    supabaseServer!
      .from("documents")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("id", id)
  )
  if (error) {
    console.error("[documentRepository] update error:", error)
    throw error
  }
}

export async function softDeleteDocument(id: string) {
  if (!isSupabaseEnabled()) return
  const { error } = await supabaseServer!
    .from("documents")
    .update({ is_deleted: true, updated_at: new Date().toISOString() })
    .eq("id", id)
  if (error) {
    console.error("[documentRepository] softDelete error:", error)
    throw error
  }
}

export async function touchDocument(id: string) {
  if (!isSupabaseEnabled()) return
  const { error } = await supabaseServer!
    .from("documents")
    .update({ last_accessed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id)
  if (error) {
    console.error("[documentRepository] touch error:", error)
  }
}

export async function hardDeleteDocument(id: string) {
  if (!isSupabaseEnabled()) return
  const { error } = await withRepoRetry(() =>
    supabaseServer!.from("documents").delete().eq("id", id)
  )
  if (error) {
    console.error("[documentRepository] hardDelete error:", error)
    throw error
  }
}

export async function getDocumentStoragePaths(id: string): Promise<Pick<DbDocument, "storage_path" | "parsed_path"> | null> {
  if (!isSupabaseEnabled()) return null
  const { data, error } = await withRepoRetry(() =>
    supabaseServer!.from("documents")
      .select("storage_path,parsed_path")
      .eq("id", id)
      .eq("is_deleted", false)
      .single()
  )
  if (error) {
    if (error.code === "PGRST116") return null
    console.error("[documentRepository] get paths error:", error)
    throw error
  }
  return data as Pick<DbDocument, "storage_path" | "parsed_path"> | null
}
