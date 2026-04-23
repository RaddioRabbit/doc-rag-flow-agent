import { NextRequest, NextResponse } from "next/server"
import { loadDocumentFromDb } from "@/lib/api/documents"
import {
  listSessionsByDocumentId,
  createSession,
} from "@/lib/supabase/repositories/sessionRepository"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"
import { getDocumentById } from "@/lib/supabase/repositories/documentRepository"

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" }

async function verifyDocumentAccess(documentId: string, userId: string) {
  const doc = await loadDocumentFromDb(documentId)
  if (!doc) {
    return { ok: false, status: 404, error: "Document not found" } as const
  }

  const dbDoc = await getDocumentById(documentId)
  if (dbDoc && dbDoc.user_id && dbDoc.user_id !== userId) {
    return { ok: false, status: 403, error: "Forbidden" } as const
  }

  return { ok: true, doc } as const
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const { id } = await params
    const access = await verifyDocumentAccess(id, user.id)
    if (!access.ok) {
      return NextResponse.json({ success: false, error: access.error }, { status: access.status })
    }

    const sessions = await listSessionsByDocumentId(id)
    return NextResponse.json(
      {
        data: sessions.map((s) => ({
          id: s.id,
          title: s.title,
          updated_at: s.updated_at,
          created_at: s.created_at,
          message_count: s.message_count ?? 0,
        })),
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (err: any) {
    console.error("[sessions] list error:", err)
    return NextResponse.json(
      { data: [] },
      { status: 200, headers: NO_STORE_HEADERS }
    )
  }
}

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const { id } = await params
    const access = await verifyDocumentAccess(id, user.id)
    if (!access.ok) {
      return NextResponse.json({ success: false, error: access.error }, { status: access.status })
    }

    const session = await createSession(id)
    return NextResponse.json({
      id: session.id,
      title: session.title,
      created_at: session.created_at,
      updated_at: session.updated_at,
      message_count: session.message_count ?? 0,
    })
  } catch (err: any) {
    console.error("[sessions] create error:", err)
    return NextResponse.json(
      { success: false, error: err?.message || "创建会话失败" },
      { status: 500 }
    )
  }
}
