import { NextRequest, NextResponse } from "next/server"
import { softDeleteSession } from "@/lib/supabase/repositories/sessionRepository"

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  try {
    const { sessionId } = await params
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
