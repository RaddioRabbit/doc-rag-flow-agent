"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { motion, AnimatePresence } from "framer-motion"
import {
  FileText,
  Search,
  MessageSquare,
  Trash2,
  Upload,
  Loader2,
  File,
} from "lucide-react"

import { GlobalNav } from "@/components/global-nav"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

interface DocumentItem {
  id: string
  filename: string
  file_type: string
  status: string
  parsed_at: string | null
  updated_at: string
  last_accessed_at: string | null
  chunk_count: number | null
}

function statusBadge(status: string) {
  switch (status) {
    case "ready":
      return { label: "已完成", variant: "secondary" as const }
    case "parsing":
      return { label: "解析中", variant: "default" as const }
    case "uploaded":
      return { label: "待解析", variant: "outline" as const }
    case "failed":
      return { label: "失败", variant: "destructive" as const }
    default:
      return { label: status, variant: "outline" as const }
  }
}

function fileIcon(fileType: string) {
  switch (fileType) {
    case "pdf":
      return (
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400">
          <FileText className="h-5 w-5" />
        </div>
      )
    case "doc":
    case "docx":
      return (
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/30 dark:text-blue-400">
          <FileText className="h-5 w-5" />
        </div>
      )
    case "md":
      return (
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-50 text-purple-600 dark:bg-purple-950/30 dark:text-purple-400">
          <FileText className="h-5 w-5" />
        </div>
      )
    default:
      return (
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <File className="h-5 w-5" />
        </div>
      )
  }
}

function formatDate(iso: string | null) {
  if (!iso) return "—"
  const d = new Date(iso)
  return d.toLocaleString("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export default function LibraryPage() {
  const router = useRouter()
  const [documents, setDocuments] = React.useState<DocumentItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [query, setQuery] = React.useState("")
  const [deleteId, setDeleteId] = React.useState<string | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch("/api/documents")
        const json = await res.json()
        if (!cancelled) {
          setDocuments(json.data || [])
        }
      } catch (err) {
        console.error("[library] load error:", err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  const filtered = React.useMemo(() => {
    if (!query.trim()) return documents
    const q = query.toLowerCase()
    return documents.filter((d) => d.filename.toLowerCase().includes(q))
  }, [documents, query])

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/documents/${deleteId}`, { method: "DELETE" })
      if (res.ok) {
        setDocuments((prev) => prev.filter((d) => d.id !== deleteId))
      }
    } catch (err) {
      console.error("[library] delete error:", err)
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <GlobalNav />
      <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="font-serif text-2xl font-medium tracking-tight text-foreground">
                文档库
              </h1>
              <p className="text-sm text-muted-foreground">
                管理你上传的文档，随时开始问答
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="搜索文档..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="w-full pl-9 sm:w-64"
                />
              </div>
              <Link href="/upload">
                <Button>
                  <Upload className="mr-2 h-4 w-4" />
                  上传
                </Button>
              </Link>
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-40 animate-pulse rounded-xl bg-muted"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 py-20 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted">
                <FileText className="h-6 w-6 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium text-foreground">
                {query.trim() ? "没有找到匹配的文档" : "还没有文档"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {query.trim()
                  ? "换个关键词试试"
                  : "上传第一个文档，开始 AI 问答之旅"}
              </p>
              {!query.trim() && (
                <Link href="/upload" className="mt-4 inline-block">
                  <Button>去上传</Button>
                </Link>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence>
                {filtered.map((doc, idx) => {
                  const status = statusBadge(doc.status)
                  return (
                    <motion.div
                      key={doc.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.98 }}
                      transition={{ duration: 0.35, delay: idx * 0.05 }}
                    >
                      <Card className="flex h-full flex-col overflow-hidden border-border/60 bg-card transition-shadow hover:shadow-sm">
                        <CardContent className="flex-1 p-4">
                          <div className="mb-3 flex items-start justify-between gap-3">
                            {fileIcon(doc.file_type)}
                            <Badge variant={status.variant}>{status.label}</Badge>
                          </div>
                          <h3 className="line-clamp-2 text-sm font-medium text-foreground">
                            {doc.filename}
                          </h3>
                          <p className="mt-1 text-xs text-muted-foreground">
                            更新于 {formatDate(doc.updated_at)}
                          </p>
                        </CardContent>
                        <CardFooter className="gap-2 border-t bg-muted/40 p-3">
                          {doc.status === "ready" ? (
                            <Link
                              href={`/chat?documentId=${encodeURIComponent(doc.id)}`}
                              className="flex-1"
                            >
                              <Button size="sm" className="w-full gap-1">
                                <MessageSquare className="h-4 w-4" />
                                继续对话
                              </Button>
                            </Link>
                          ) : (
                            <Button
                              size="sm"
                              className="flex-1 gap-1"
                              disabled
                            >
                              <MessageSquare className="h-4 w-4" />
                              继续对话
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className="shrink-0 px-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setDeleteId(doc.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </CardFooter>
                      </Card>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>
          )}
        </div>
      </main>

      <Dialog open={!!deleteId} onOpenChange={(v) => !v && setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除文档</DialogTitle>
            <DialogDescription>
              确定要删除这个文档吗？删除后该文档及其所有会话都将无法恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteId(null)}
              disabled={deleting}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
