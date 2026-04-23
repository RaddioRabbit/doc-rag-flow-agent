import { NextRequest, NextResponse } from "next/server"
import { loadDocumentFromDb } from "@/lib/api/documents"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"
import { getDocumentById } from "@/lib/supabase/repositories/documentRepository"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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

    let progress = 0
    if (doc.status === "uploaded") progress = 0
    else if (doc.status === "parsing") progress = 50
    else if (doc.status === "ready") progress = 100
    else if (doc.status === "failed") progress = 0

    return NextResponse.json({
      documentId: doc.id,
      fileName: doc.fileName,
      status: doc.status,
      progress,
      error: doc.errorMessage || null,
      mineruTaskId: doc.mineruTaskId || null,
      storagePath: doc.storagePath || null,
      parsedPath: doc.parsedPath || null,
    })
  } catch (err: any) {
    console.error("[status] error:", err)
    return NextResponse.json(
      { success: false, error: err?.message || "Internal server error" },
      { status: 500 }
    )
  }
}
