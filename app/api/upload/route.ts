import { NextRequest, NextResponse } from "next/server"
import { v4 as uuidv4 } from "uuid"
import { createDocument, getOriginalFilePublicUrl } from "@/lib/api/documents"
import { uploadFile, getOriginalFilePath } from "@/lib/supabase/storage"
import { getUser, unauthorizedResponse } from "@/lib/auth/server"
import path from "path"

const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx", ".md", ".txt"]
const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/markdown",
  "text/plain",
]

function inferFileType(fileName: string): "pdf" | "doc" | "docx" | "md" | "txt" {
  const ext = path.extname(fileName).toLowerCase()
  switch (ext) {
    case ".pdf":
      return "pdf"
    case ".doc":
      return "doc"
    case ".docx":
      return "docx"
    case ".md":
      return "md"
    case ".txt":
      return "txt"
    default:
      return "txt"
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getUser()
    if (!user) return unauthorizedResponse()

    const formData = await req.formData()
    const file = formData.get("file")

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: "Missing 'file' field" },
        { status: 400 }
      )
    }

    const fileName = file.name
    const ext = path.extname(fileName).toLowerCase()

    if (!ALLOWED_EXTENSIONS.includes(ext) && !ALLOWED_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { success: false, error: `Invalid file type. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}` },
        { status: 400 }
      )
    }

    const documentId = uuidv4()
    const fileType = inferFileType(fileName)
    const storagePath = getOriginalFilePath(documentId, fileName)

    const buffer = Buffer.from(await file.arrayBuffer())
    await uploadFile(storagePath, buffer, file.type || undefined)

    await createDocument(documentId, fileName, fileType, storagePath, user.id)

    const downloadUrl = getOriginalFilePublicUrl(documentId, fileName)

    return NextResponse.json({
      success: true,
      documentId,
      fileName,
      fileSize: file.size,
      fileType,
      downloadUrl,
    })
  } catch (err) {
    console.error("[upload] error:", err)
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    )
  }
}
