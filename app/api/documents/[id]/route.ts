import { NextRequest, NextResponse } from "next/server"
import { softDeleteDocument, hardDeleteDocument, getDocumentById } from "@/lib/supabase/repositories/documentRepository"
import { deleteVectorsByDocumentId } from "@/lib/api/pinecone"
import { deleteEntitiesByDocumentId } from "@/lib/api/entities"
import { deleteRelationshipsByDocumentId } from "@/lib/api/relationships"
import { deletePrefix } from "@/lib/supabase/storage"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const { id } = await params

    // Verify ownership
    const doc = await getDocumentById(id)
    if (!doc) {
      return NextResponse.json({ success: false, error: "Document not found" }, { status: 404 })
    }
    if (doc.user_id && doc.user_id !== user.id) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 })
    }

    // Soft delete in Supabase DB
    await softDeleteDocument(id)

    // Hard delete DB record
    await hardDeleteDocument(id)

    // Delete Supabase Storage files under the document prefix
    await deletePrefix(`${id}/`).catch((err) => {
      console.error("[documents] storage cleanup error:", err)
    })

    // Async cleanup Pinecone vectors (do not await to avoid timeout)
    deleteVectorsByDocumentId(id).catch((err) => {
      console.error("[documents] pinecone chunk cleanup error:", err)
    })
    deleteEntitiesByDocumentId(id).catch((err) => {
      console.error("[documents] pinecone entity cleanup error:", err)
    })
    deleteRelationshipsByDocumentId(id).catch((err) => {
      console.error("[documents] pinecone relationship cleanup error:", err)
    })

    return NextResponse.json({ success: true })
  } catch (err: any) {
    console.error("[documents] delete error:", err)
    return NextResponse.json(
      { success: false, error: err?.message || "删除失败" },
      { status: 500 }
    )
  }
}
