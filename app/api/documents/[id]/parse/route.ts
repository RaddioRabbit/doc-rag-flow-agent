import { NextRequest, NextResponse } from "next/server"
import { loadDocumentFromDb } from "@/lib/api/documents"
import { parseDocument } from "@/lib/api/parser"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"
import { getDocumentById } from "@/lib/supabase/repositories/documentRepository"

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const { id } = await params
    const doc = await loadDocumentFromDb(id)
    if (!doc) {
      return NextResponse.json({ success: false, error: "Document not found" }, { status: 404 })
    }

    const dbDoc = await getDocumentById(id)
    if (dbDoc?.user_id && dbDoc.user_id !== user.id) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 })
    }

    const result = await parseDocument(id)
    return NextResponse.json({
      success: result.success,
      taskId: result.taskId,
      status: result.status,
    })
  } catch (err: any) {
    console.error("[parse] error:", err)
    return NextResponse.json(
      { success: false, error: err?.message || "Internal server error" },
      { status: 500 }
    )
  }
}
