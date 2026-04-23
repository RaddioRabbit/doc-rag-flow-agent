import { NextRequest, NextResponse } from "next/server"
import { softDeleteSession, getSessionById } from "@/lib/supabase/repositories/sessionRepository"
import { getDocumentById } from "@/lib/supabase/repositories/documentRepository"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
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

    await softDeleteSession(sessionId)
    return NextResponse.json({ success: true })
  } catch (err: any) {
    console.error("[sessions] delete error:", err)
    return NextResponse.json(
      { success: false, error: err?.message || "删除会话失败" },
      { status: 500 }
    )
  }
}
