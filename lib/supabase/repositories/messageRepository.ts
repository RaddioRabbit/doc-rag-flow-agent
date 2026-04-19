import { supabaseServer, isSupabaseEnabled, withRepoRetry } from "../server"

export interface DbChatMessage {
  id: string
  session_id: string
  role: string
  content: string
  images?: { url: string; alt?: string }[] | null
  created_at: string
}

export async function listMessagesBySessionId(sessionId: string): Promise<DbChatMessage[]> {
  if (!isSupabaseEnabled()) return []
  const { data, error } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_messages")
      .select("*")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true })
  )

  if (error) {
    console.error("[messageRepository] list error:", error)
    throw error
  }
  return (data || []) as DbChatMessage[]
}

export async function createMessage(
  sessionId: string,
  role: string,
  content: string,
  images?: { url: string; alt?: string }[] | null
): Promise<DbChatMessage> {
  if (!isSupabaseEnabled()) {
    return {
      id: `fallback-${Date.now()}`,
      session_id: sessionId,
      role,
      content,
      images,
      created_at: new Date().toISOString(),
    }
  }
  const { data, error } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_messages")
      .insert({
        session_id: sessionId,
        role,
        content,
        images: images ?? null,
        created_at: new Date().toISOString(),
      })
      .select()
      .single()
  )

  if (error) {
    console.error("[messageRepository] create error:", error)
    throw error
  }
  return data as DbChatMessage
}

export async function createMessagesBatch(
  messages: { session_id: string; role: string; content: string; images?: { url: string; alt?: string }[] | null }[]
): Promise<DbChatMessage[]> {
  if (!isSupabaseEnabled()) {
    return messages.map((m, i) => ({
      id: `fallback-${Date.now()}-${i}`,
      session_id: m.session_id,
      role: m.role,
      content: m.content,
      images: m.images,
      created_at: new Date().toISOString(),
    }))
  }
  const { data, error } = await withRepoRetry(() =>
    supabaseServer!
      .from("chat_messages")
      .insert(
        messages.map((m) => ({
          session_id: m.session_id,
          role: m.role,
          content: m.content,
          images: m.images ?? null,
          created_at: new Date().toISOString(),
        }))
      )
      .select()
  )

  if (error) {
    console.error("[messageRepository] createBatch error:", error)
    throw error
  }
  return (data || []) as DbChatMessage[]
}
