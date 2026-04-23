import { supabaseServer, isSupabaseEnabled, withRepoRetry } from "../server"

export interface DbChatSession {
  id: string
  document_id: string
  user_id: string | null
  title: string | null
  created_at: string
  updated_at: string
  is_deleted: boolean
  message_count?: number
}

function mapSessionRow(row: any): DbChatSession {
  const { chat_messages, ...rest } = row
  const count =
    Array.isArray(chat_messages) && chat_messages.length > 0
      ? Number(chat_messages[0]?.count ?? 0)
      : 0
  return { ...rest, message_count: count } as DbChatSession
}

export async function listSessionsByDocumentId(
  documentId: string
): Promise<DbChatSession[]> {
  if (!isSupabaseEnabled()) return []
  const { data, error } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_sessions")
      .select("*, chat_messages(count)")
      .eq("document_id", documentId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
  )

  if (error) {
    console.error("[sessionRepository] list error:", error)
    throw error
  }
  return (data || []).map(mapSessionRow)
}

export async function getSessionById(
  id: string
): Promise<DbChatSession | null> {
  if (!isSupabaseEnabled()) return null
  const { data, error } = await supabaseServer!
    .from("chat_sessions")
    .select("*")
    .eq("id", id)
    .eq("is_deleted", false)
    .single()

  if (error) {
    if (error.code === "PGRST116") return null
    console.error("[sessionRepository] get error:", error)
    throw error
  }
  return data as DbChatSession | null
}

function getNextSessionTitle(sessions: DbChatSession[]): string {
  const maxNum = sessions.reduce((max, s) => {
    const match = s.title?.match(/^对话(\d+)$/)
    return match ? Math.max(max, parseInt(match[1], 10)) : max
  }, 0)
  return `对话${maxNum + 1}`
}

export async function createSession(
  documentId: string,
  title?: string,
  userId?: string
): Promise<DbChatSession> {
  if (!isSupabaseEnabled()) {
    const now = new Date().toISOString()
    return {
      id: `fallback-${Date.now()}`,
      document_id: documentId,
      user_id: userId || null,
      title: title || "对话1",
      created_at: now,
      updated_at: now,
      is_deleted: false,
    }
  }

  // 复用任意已有空会话，避免反复进出页面时堆积草稿会话。
  const { data: existingRows } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_sessions")
      .select("*, chat_messages(count)")
      .eq("document_id", documentId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
  )

  const sessions = (existingRows || []).map(mapSessionRow)
  const generatedTitle = title || getNextSessionTitle(sessions)

  const emptySession = sessions.find(
    (session) => (session.message_count ?? 0) === 0
  )
  if (emptySession) {
    // 如果空会话使用了旧的默认标题，更新为当前正确的编号
    if (!title && emptySession.title !== generatedTitle) {
      await withRepoRetry(() =>
        supabaseServer!
          .from("chat_sessions")
          .update({ title: generatedTitle, updated_at: new Date().toISOString() })
          .eq("id", emptySession.id)
      )
      return { ...emptySession, title: generatedTitle }
    }
    return emptySession
  }

  // 否则新建
  const { data, error } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_sessions")
      .insert({
        document_id: documentId,
        user_id: userId || null,
        title: generatedTitle,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select()
      .single()
  )

  if (error) {
    console.error("[sessionRepository] create error:", error)
    throw error
  }
  return data as DbChatSession
}

export async function updateSession(
  id: string,
  updates: Partial<Omit<DbChatSession, "id">>
) {
  if (!isSupabaseEnabled()) return
  const { error } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_sessions")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("id", id)
  )
  if (error) {
    console.error("[sessionRepository] update error:", error)
    throw error
  }
}

export async function softDeleteSession(id: string) {
  if (!isSupabaseEnabled()) return
  const { error } = await supabaseServer!
    .from("chat_sessions")
    .update({ is_deleted: true, updated_at: new Date().toISOString() })
    .eq("id", id)
  if (error) {
    console.error("[sessionRepository] softDelete error:", error)
    throw error
  }
}
