import { NextRequest, NextResponse } from "next/server"
import { readFile } from "fs/promises"
import { getDocumentPath } from "@/lib/api/documents"
import path from "path"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ documentId: string; path: string[] }> }
) {
  try {
    const { documentId, path: pathSegments } = await params
    const base = getDocumentPath(documentId)
    const relative = (pathSegments || []).join("/")
    const target = path.resolve(path.join(base, "images", relative))
    const resolvedBase = path.resolve(path.join(base, "images"))

    if (!target.startsWith(resolvedBase + path.sep) && target !== resolvedBase) {
      return NextResponse.json({ success: false, error: "Invalid path" }, { status: 400 })
    }

    const buffer = await readFile(target)
    const ext = path.extname(target).toLowerCase()
    let contentType = "application/octet-stream"
    if (ext === ".png") contentType = "image/png"
    else if (ext === ".jpg" || ext === ".jpeg") contentType = "image/jpeg"
    else if (ext === ".gif") contentType = "image/gif"
    else if (ext === ".svg") contentType = "image/svg+xml"
    else if (ext === ".webp") contentType = "image/webp"
    else if (ext === ".bmp") contentType = "image/bmp"

    return new NextResponse(buffer, {
      headers: { "Content-Type": contentType },
    })
  } catch (err) {
    console.error("[extracted] error:", err)
    return NextResponse.json({ success: false, error: "Image not found" }, { status: 404 })
  }
}
