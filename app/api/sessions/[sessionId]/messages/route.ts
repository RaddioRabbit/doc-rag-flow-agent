import { NextRequest, NextResponse } from "next/server"
import { listMessagesBySessionId } from "@/lib/supabase/repositories/messageRepository"
import { getSessionById } from "@/lib/supabase/repositories/sessionRepository"
import { getDocumentById } from "@/lib/supabase/repositories/documentRepository"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" }

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const { sessionId } = await params
    const session = await getSessionById(sessionId)
    if (!session) {
      return NextResponse.json({ success: false, error: "Session not found" }, { status: 404 })
    }

    const doc = await getDocumentById(session.document_id)
    if (doc?.user_id && doc.user_id !== user.id) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 })
    }

    const messages = await listMessagesBySessionId(sessionId)
    return NextResponse.json(
      {
        data: messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          images: m.images || undefined,
          created_at: m.created_at,
        })),
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (err: any) {
    console.error("[messages] list error:", err)
    return NextResponse.json(
      { data: [] },
      { status: 200, headers: NO_STORE_HEADERS }
    )
  }
}
