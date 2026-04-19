import { NextRequest, NextResponse } from "next/server"
import { loadDocumentFromDb } from "@/lib/api/documents"
import {
  listSessionsByDocumentId,
  createSession,
} from "@/lib/supabase/repositories/sessionRepository"

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" }

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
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
    const { id } = await params
    const doc = await loadDocumentFromDb(id)
    if (!doc) {
      return NextResponse.json(
        { success: false, error: "Document not found" },
        { status: 404 }
      )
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
