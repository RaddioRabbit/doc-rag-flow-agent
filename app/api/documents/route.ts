import { NextRequest, NextResponse } from "next/server"
import { listDocuments, softDeleteDocument } from "@/lib/supabase/repositories/documentRepository"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"

export async function GET(req: NextRequest) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const { searchParams } = new URL(req.url)
    const page = parseInt(searchParams.get("page") || "1", 10)
    const limit = parseInt(searchParams.get("limit") || "20", 10)
    const sort = searchParams.get("sort") || "updated_at"
    const order = (searchParams.get("order") || "desc") as "asc" | "desc"

    const result = await listDocuments({ page, limit, sort, order, userId: user.id })
    return NextResponse.json(result)
  } catch (err: any) {
    console.error("[documents] list error:", err)
    return NextResponse.json(
      { data: [], pagination: { page: 1, limit: 20, total: 0 } },
      { status: 200 }
    )
  }
}
