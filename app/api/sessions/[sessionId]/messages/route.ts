import { NextRequest, NextResponse } from "next/server"
import { listMessagesBySessionId } from "@/lib/supabase/repositories/messageRepository"

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" }

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { sessionId } = await params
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
