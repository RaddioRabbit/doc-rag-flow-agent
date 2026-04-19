import { NextRequest, NextResponse } from "next/server"
import { softDeleteDocument, hardDeleteDocument } from "@/lib/supabase/repositories/documentRepository"
import { deleteVectorsByDocumentId } from "@/lib/api/pinecone"
import { deleteEntitiesByDocumentId } from "@/lib/api/entities"
import { deleteRelationshipsByDocumentId } from "@/lib/api/relationships"
import { deletePrefix } from "@/lib/supabase/storage"

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params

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
