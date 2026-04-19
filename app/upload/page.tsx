"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { motion, AnimatePresence } from "framer-motion"
import {
  Upload,
  FileText,
  AlertCircle,
  ArrowRight,
} from "lucide-react"

import { GlobalNav } from "@/components/global-nav"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { cn } from "@/lib/utils"

// ------------------------------------------------------------------
// Types
// ------------------------------------------------------------------

type UploadStatus = "idle" | "uploading" | "parsing" | "ready" | "error"

interface UploadState {
  status: UploadStatus
  progress: number
  fileName: string
  fileSize: number
  documentId: string | null
  errorMessage?: string
}

const ALLOWED_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/markdown",
  "text/plain",
]

const ACCEPT_STRING =
  ".pdf,.doc,.docx,.md,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain"

// ------------------------------------------------------------------
// Utilities
// ------------------------------------------------------------------

function formatBytes(bytes: number) {
  if (bytes === 0) return "0 B"
  const k = 1024
  const sizes = ["B", "KB", "MB", "GB"]
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / k ** i).toFixed(1))} ${sizes[i]}`
}

function statusLabel(status: UploadStatus) {
  switch (status) {
    case "idle":
      return "等待上传"
    case "uploading":
      return "正在上传"
    case "parsing":
      return "正在解析文档"
    case "ready":
      return "解析完成"
    case "error":
      return "处理失败"
  }
}

function statusDescription(status: UploadStatus, fileName: string) {
  switch (status) {
    case "idle":
      return "拖拽文件到此处，或点击选择文件"
    case "uploading":
      return `正在接收《${fileName}》...`
    case "parsing":
      return `正在解析《${fileName}》，请稍候`
    case "ready":
      return `《${fileName}》已准备就绪，可以开始问答`
    case "error":
      return `《${fileName}》处理时出现问题`
  }
}

// ------------------------------------------------------------------
// Components
// ------------------------------------------------------------------

function UploadZone({
  onFileSelect,
  disabled,
}: {
  onFileSelect: (file: File) => void
  disabled: boolean
}) {
  const [isDragging, setIsDragging] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    if (!disabled) setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    if (disabled) return
    const file = e.dataTransfer.files?.[0]
    if (file && ALLOWED_TYPES.includes(file.type)) {
      onFileSelect(file)
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) onFileSelect(file)
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      className={cn(
        "relative cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition-all duration-300",
        isDragging
          ? "border-primary bg-accent/40"
          : "border-border bg-card hover:border-muted-foreground/30 hover:bg-muted/40"
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_STRING}
        className="sr-only"
        onChange={handleChange}
        disabled={disabled}
      />
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted">
        <Upload className="h-6 w-6 text-muted-foreground" />
      </div>
      <p className="text-sm font-medium text-foreground">
        点击或拖拽文件到此处上传
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        支持 PDF、Word、Markdown、TXT，最大 200MB
      </p>
    </motion.div>
  )
}

function ProcessingCard({ state }: { state: UploadState }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
    >
      <Card className="overflow-hidden border-border/60 bg-card/80 backdrop-blur-sm">
        <CardContent className="p-6">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-muted">
              <FileText className="h-5 w-5 text-muted-foreground" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-medium text-foreground">
                  {state.fileName}
                </p>
                <Badge variant="secondary" className="shrink-0 text-xs">
                  {formatBytes(state.fileSize)}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {statusDescription(state.status, state.fileName)}
              </p>

              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">
                    {statusLabel(state.status)}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {state.progress}%
                  </span>
                </div>
                <Progress value={state.progress} className="h-2" />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  )
}

// ------------------------------------------------------------------
// Page
// ------------------------------------------------------------------

export default function UploadPage() {
  const router = useRouter()
  const [state, setState] = React.useState<UploadState>({
    status: "idle",
    progress: 0,
    fileName: "",
    fileSize: 0,
    documentId: null,
  })
  const intervalRef = React.useRef<NodeJS.Timeout | null>(null)

  const clearPoll = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }

  const startStatusPolling = React.useCallback((documentId: string) => {
    setState((s) => ({ ...s, status: "parsing", progress: 10 }))

    intervalRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/documents/${documentId}/status`)
        const data = await res.json()
        if (!res.ok) {
          throw new Error(data.error || "Status check failed")
        }

        setState((prev) => {
          if (prev.status === "error") {
            clearPoll()
            return prev
          }
          if (data.status === "ready") {
            clearPoll()
            return { ...prev, status: "ready", progress: 100 }
          }
          if (data.status === "failed") {
            clearPoll()
            return {
              ...prev,
              status: "error",
              progress: 0,
              errorMessage: data.error || "解析失败",
            }
          }
          const nextProgress = Math.min(Math.max(prev.progress + 5, 10), 95)
          return { ...prev, progress: nextProgress }
        })
      } catch (err: any) {
        console.error("[polling] error:", err)
      }
    }, 1500)
  }, [])

  const handleFileSelect = async (file: File) => {
    setState({
      status: "uploading",
      progress: 0,
      fileName: file.name,
      fileSize: file.size,
      documentId: null,
    })

    const uploadInterval = setInterval(() => {
      setState((prev) => {
        const next = Math.min(prev.progress + 10, 90)
        if (next >= 90) clearInterval(uploadInterval)
        return { ...prev, progress: next }
      })
    }, 150)

    try {
      const formData = new FormData()
      formData.append("file", file)

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      })
      const data = await res.json()

      clearInterval(uploadInterval)

      if (!res.ok || !data.success) {
        setState((s) => ({
          ...s,
          status: "error",
          progress: 0,
          errorMessage: data.error || "上传失败",
        }))
        return
      }

      setState((s) => ({
        ...s,
        documentId: data.documentId,
        progress: 100,
      }))

      const parseRes = await fetch(`/api/documents/${data.documentId}/parse`, {
        method: "POST",
      })
      const parseData = await parseRes.json()

      if (!parseRes.ok || !parseData.success) {
        setState((s) => ({
          ...s,
          status: "error",
          progress: 0,
          errorMessage: parseData.error || "解析启动失败",
        }))
        return
      }

      startStatusPolling(data.documentId)
    } catch (err: any) {
      clearInterval(uploadInterval)
      setState((s) => ({
        ...s,
        status: "error",
        progress: 0,
        errorMessage: err?.message || "网络错误",
      }))
    }
  }

  const handleGoToChat = () => {
    if (state.documentId) {
      router.push(`/chat?documentId=${encodeURIComponent(state.documentId)}`)
    }
  }

  const isDone = state.status === "ready"

  React.useEffect(() => {
    return () => clearPoll()
  }, [])

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <GlobalNav />
      <main className="relative flex flex-1 flex-col items-center justify-center px-6 py-12">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-[20%] left-1/2 aspect-square w-[80vw] -translate-x-1/2 rounded-full bg-gradient-radial from-accent/40 via-transparent to-transparent opacity-60 blur-3xl" />
          <div className="absolute top-[40%] right-0 aspect-square w-[50vw] rounded-full bg-gradient-radial from-primary/10 via-transparent to-transparent opacity-50 blur-3xl" />
        </div>

        <div className="relative z-10 w-full max-w-xl">
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="mb-10 text-center"
          >
            <h1 className="font-serif text-3xl font-medium tracking-tight text-foreground sm:text-4xl">
              文档轻松查
            </h1>
            <p className="mt-3 text-sm text-muted-foreground">
              上传文档，让 AI 读懂每一页文字与图表
            </p>
          </motion.div>

          <div className="space-y-4">
            {state.status === "idle" && (
              <UploadZone onFileSelect={handleFileSelect} disabled={false} />
            )}

            {state.status !== "idle" && <ProcessingCard state={state} />}

            <AnimatePresence mode="wait">
              {state.status === "error" && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                >
                  <Alert variant="destructive" className="mt-4">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                      {state.errorMessage || "文档处理失败，请稍后重试或更换文件。"}
                    </AlertDescription>
                  </Alert>
                </motion.div>
              )}
            </AnimatePresence>

            {isDone && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="mt-6 flex justify-center"
              >
                <Button
                  size="lg"
                  onClick={handleGoToChat}
                  className="gap-2 rounded-full px-8"
                >
                  <span>开始问答</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </motion.div>
            )}
          </div>

          <Separator className="my-10 opacity-60" />

          <div className="text-center">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              支持的格式
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {["PDF", "Word (.doc/.docx)", "Markdown", "TXT"].map((fmt) => (
                <Badge
                  key={fmt}
                  variant="outline"
                  className="rounded-full px-3 py-1 text-xs font-normal"
                >
                  {fmt}
                </Badge>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
