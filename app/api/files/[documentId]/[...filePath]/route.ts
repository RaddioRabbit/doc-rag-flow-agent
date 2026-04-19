import { NextRequest, NextResponse } from "next/server"
import { readFile } from "fs/promises"
import path from "path"
import { getDocumentPath } from "@/lib/api/documents"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ documentId: string; filePath: string[] }> }
) {
  try {
    const { documentId, filePath } = await params
    const base = getDocumentPath(documentId)
    const relative = (filePath || []).join("/")
    const target = path.resolve(path.join(base, relative))
    const resolvedBase = path.resolve(base)

    if (!target.startsWith(resolvedBase + path.sep) && target !== resolvedBase) {
      return NextResponse.json({ success: false, error: "Invalid path" }, { status: 400 })
    }

    const buffer = await readFile(target)
    const ext = path.extname(target).toLowerCase()
    let contentType = "application/octet-stream"
    if (ext === ".pdf") contentType = "application/pdf"
    else if (ext === ".md") contentType = "text/markdown"
    else if (ext === ".txt") contentType = "text/plain"
    else if (ext === ".doc") contentType = "application/msword"
    else if (ext === ".docx") contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    else if (ext === ".png") contentType = "image/png"
    else if (ext === ".jpg" || ext === ".jpeg") contentType = "image/jpeg"
    else if (ext === ".gif") contentType = "image/gif"
    else if (ext === ".svg") contentType = "image/svg+xml"
    else if (ext === ".webp") contentType = "image/webp"
    else if (ext === ".bmp") contentType = "image/bmp"

    return new NextResponse(buffer, {
      headers: { "Content-Type": contentType },
    })
  } catch (err) {
    console.error("[files] error:", err)
    return NextResponse.json({ success: false, error: "File not found" }, { status: 404 })
  }
}
