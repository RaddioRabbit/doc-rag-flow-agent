"use client"

import * as React from "react"
import { Suspense } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import { motion, AnimatePresence } from "framer-motion"
import ReactMarkdown from "react-markdown"
import type { Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import rehypeRaw from "rehype-raw"
import {
  Send,
  FileText,
  Image as ImageIcon,
  ArrowLeft,
  Plus,
  Sparkles,
  Loader2,
  AlertCircle,
} from "lucide-react"

import { GlobalNav } from "@/components/global-nav"
import {
  SessionSidebarDesktop,
  SessionSidebarMobile,
  type Session,
} from "@/components/chat/session-sidebar"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { pickSessionToRestore } from "@/lib/chat/session-selection"
import { escapeRegExp } from "@/lib/utils"

// ------------------------------------------------------------------
// Types
// ------------------------------------------------------------------

interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  images?: { url: string; alt?: string; caption?: string }[]
  isStreaming?: boolean
}

type FetchError = Error & { status?: number }

// ------------------------------------------------------------------
// Components
// ------------------------------------------------------------------

function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] sm:max-w-[75%]">
        <div className="rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-relaxed text-primary-foreground shadow-sm">
          {content}
        </div>
      </div>
    </div>
  )
}

const markdownComponents: Components = {
  img: ({ src, alt }) => {
    const url = typeof src === "string" ? src : undefined
    if (!url) return null
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="group relative my-2 inline-block overflow-hidden rounded-lg border border-border bg-muted"
      >
        <img
          src={url}
          alt={alt || "图片"}
          className="h-32 w-auto max-w-full object-cover transition-transform duration-300 group-hover:scale-105 sm:h-40"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
      </a>
    )
  },
}

function AssistantBubble({
  content,
  images,
  isStreaming,
}: {
  content: string
  images?: { url: string; alt?: string; caption?: string }[]
  isStreaming?: boolean
}) {
  return (
    <div className="flex justify-start">
      <div className="max-w-[92%] sm:max-w-[80%]">
        <div className="flex items-start gap-3">
          <Avatar className="mt-0.5 h-8 w-8 border border-border">
            <AvatarFallback className="bg-accent text-xs font-medium text-accent-foreground">
              AI
            </AvatarFallback>
          </Avatar>

          <div className="min-w-0 flex-1">
            <div className="rounded-2xl rounded-tl-md border border-border bg-card px-4 py-3 text-sm leading-relaxed text-foreground shadow-sm">
              <div className="prose-chat">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  rehypePlugins={[rehypeRaw]}
                  components={markdownComponents}
                >
                  {content || " "}
                </ReactMarkdown>
              </div>
              {isStreaming && (
                <span className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-full bg-primary align-middle" />
              )}

              <AnimatePresence>
                {images && images.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    className="mt-4 border-t border-dashed border-border pt-3"
                  >
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>相关图片</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {images.map((img, idx) => (
                        <a
                          key={`${img.url}-${idx}`}
                          href={img.url}
                          target="_blank"
                          rel="noreferrer"
                          className="group relative overflow-hidden rounded-lg border border-border bg-muted"
                        >
                          {img.caption && (
                            <span className="absolute top-2 left-2 z-10 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                              {img.caption}
                            </span>
                          )}
                          <img
                            src={img.url}
                            alt={img.alt || `相关图片 ${idx + 1}`}
                            className="h-24 w-auto object-cover transition-transform duration-300 group-hover:scale-105 sm:h-28"
                          />
                          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
                        </a>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ChatInput({
  onSend,
  disabled,
  placeholder,
}: {
  onSend: (text: string) => void
  disabled: boolean
  placeholder?: string
}) {
  const [text, setText] = React.useState("")
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)

  const handleSend = () => {
    const trimmed = text.trim()
    if (!trimmed || disabled) return
    onSend(trimmed)
    setText("")
    if (textareaRef.current) textareaRef.current.style.height = "auto"
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  React.useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  return (
    <div className="border-t border-border bg-card/80 p-4 backdrop-blur-md">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-border bg-background p-2 shadow-sm transition-shadow focus-within:shadow-md">
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder || "输入问题，Shift + Enter 换行"}
          disabled={disabled}
          rows={1}
          className="max-h-[200px] min-h-[44px] flex-1 resize-none bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        <Button
          size="icon"
          className="h-10 w-10 shrink-0 rounded-xl"
          disabled={disabled || !text.trim()}
          onClick={handleSend}
        >
          {disabled ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
        </Button>
      </div>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        按 Enter 发送，Shift + Enter 换行
      </p>
    </div>
  )
}

function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-muted">
        <Sparkles className="h-6 w-6 text-muted-foreground" />
      </div>
      <p className="text-sm font-medium text-foreground">开始你的第一次提问</p>
      <p className="mt-1 max-w-xs text-xs text-muted-foreground">
        你可以询问文档中的概念、数据或图片含义。AI 会结合文档内容给出回答。
      </p>
    </div>
  )
}

// ------------------------------------------------------------------
// SSE helpers
// ------------------------------------------------------------------

function parseSseEvents(chunk: string): { event: string; data: string }[] {
  const events: { event: string; data: string }[] = []
  const blocks = chunk.split("\n\n")
  for (const block of blocks) {
    const lines = block.split("\n")
    let event = ""
    let data = ""
    for (const line of lines) {
      if (line.startsWith("event:")) {
        event = line.slice(6).trim()
      } else if (line.startsWith("data:")) {
        data = line.slice(5).trim()
      }
    }
    if (event && data) {
      events.push({ event, data })
    }
  }
  return events
}

async function fetchJsonNoStore<T>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(input, {
    ...init,
    cache: "no-store",
  })
  if (!res.ok) {
    const error = new Error(`请求失败: ${res.status}`) as FetchError
    error.status = res.status
    throw error
  }
  return res.json() as Promise<T>
}

function getFetchStatus(error: unknown) {
  if (!error || typeof error !== "object") return null
  const status = (error as FetchError).status
  return typeof status === "number" ? status : null
}

function getDocumentAccessErrorMessage(status: number | null) {
  if (status === 404) {
    return "当前文档不存在，可能已被删除。请返回文档库重新选择。"
  }
  if (status === 403) {
    return "你无权访问当前文档，请返回文档库重新选择。"
  }
  return "加载文档会话失败，请稍后重试。"
}

function getSessionLoadErrorMessage(status: number | null) {
  if (status === 403) {
    return "你无权访问当前文档，请返回文档库重新选择。"
  }
  return "加载文档会话失败，请稍后重试。"
}

// ------------------------------------------------------------------
// Page
// ------------------------------------------------------------------

function ChatPageInner() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const documentId = searchParams.get("documentId")
  const sessionId = searchParams.get("sessionId")

  const [messages, setMessages] = React.useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content: `你好，我是你的文档助手。我已经阅读了你上传的文档，随时可以回答关于文档内容的问题，包括文字概念和图表含义。`,
    },
  ])
  const [isStreaming, setIsStreaming] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [sessions, setSessions] = React.useState<Session[]>([])
  const [sessionsLoading, setSessionsLoading] = React.useState(false)
  const [documentName, setDocumentName] = React.useState("")
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const abortControllerRef = React.useRef<AbortController | null>(null)
  const creatingRef = React.useRef(false)
  const routerRef = React.useRef(router)
  routerRef.current = router
  const getLastSessionStorageKey = React.useCallback(
    (docId: string) => `rag-anything:last-session:${docId}`,
    []
  )

  React.useEffect(() => {
    if (!documentId || !sessionId) return
    window.localStorage.setItem(getLastSessionStorageKey(documentId), sessionId)
  }, [documentId, sessionId, getLastSessionStorageKey])

  // Auto-create default session when missing sessionId
  React.useEffect(() => {
    if (!documentId) return
    if (sessionId) return
    if (creatingRef.current) return
    creatingRef.current = true
    let cancelled = false

    const ensureSession = async () => {
      try {
        const listData = await fetchJsonNoStore<{ data?: Session[] }>(
          `/api/documents/${documentId}/sessions`
        )
        const sessionList = listData.data || []

        const lastSessionId = window.localStorage.getItem(
          getLastSessionStorageKey(documentId)
        )
        const preferredSession = pickSessionToRestore(
          sessionList,
          lastSessionId
        )
        if (preferredSession && !cancelled) {
          routerRef.current.replace(
            `/chat?documentId=${encodeURIComponent(documentId)}&sessionId=${encodeURIComponent(preferredSession.id)}`
          )
          return
        }

        // No existing sessions, create a new one
        const res = await fetch(`/api/documents/${documentId}/sessions`, {
          method: "POST",
        })
        if (!res.ok) throw new Error("创建默认会话失败")
        const data = await res.json()
        if (!cancelled) {
          routerRef.current.replace(
            `/chat?documentId=${encodeURIComponent(documentId)}&sessionId=${encodeURIComponent(data.id)}`
          )
        }
      } catch (err: any) {
        if (cancelled) return
        const status = getFetchStatus(err)
        setError(
          status === 403
            ? getDocumentAccessErrorMessage(status)
            : err?.message || getSessionLoadErrorMessage(status)
        )
      } finally {
        creatingRef.current = false
      }
    }

    ensureSession()
    return () => {
      cancelled = true
      creatingRef.current = false
    }
  }, [documentId, sessionId, getLastSessionStorageKey])

  // Load sessions and document info
  React.useEffect(() => {
    if (!documentId) return
    let cancelled = false

    const load = async () => {
      setSessionsLoading(true)
      try {
        const docData = await fetchJsonNoStore<{ fileName?: string }>(
          `/api/documents/${documentId}/status`
        )
        if (cancelled) return

        setDocumentName(docData.fileName || "")

        try {
          const sessionsData = await fetchJsonNoStore<{ data?: Session[] }>(
            `/api/documents/${documentId}/sessions`
          )
          if (cancelled) return
          setSessions(sessionsData.data || [])
          setError(null)
        } catch (err: any) {
          if (cancelled) return
          const status = getFetchStatus(err)
          setSessions([])
          setError(getSessionLoadErrorMessage(status))
        }
      } catch (err: any) {
        if (cancelled) return
        const status = getFetchStatus(err)
        if (status === 404 || status === 403) {
          setDocumentName("")
          setSessions([])
          setError(getDocumentAccessErrorMessage(status))
          return
        }
        console.error("[chat] load sidebar error:", err)
        setError(err?.message || "加载文档会话失败，请稍后重试。")
      } finally {
        if (!cancelled) setSessionsLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [documentId, sessionId])

  // Load messages when session changes
  React.useEffect(() => {
    if (!sessionId) {
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          content: `你好，我是你的文档助手。我已经阅读了你上传的文档，随时可以回答关于文档内容的问题，包括文字概念和图表含义。`,
        },
      ])
      return
    }
    let cancelled = false

    const loadMessages = async () => {
      try {
        const data = await fetchJsonNoStore<{ data?: any[] }>(
          `/api/sessions/${sessionId}/messages`
        )
        if (cancelled) return
        const loaded: ChatMessage[] = (data.data || []).map((m: any) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          images: m.images,
        }))
        setMessages(
          loaded.length > 0
            ? loaded
            : [
                {
                  id: "welcome",
                  role: "assistant",
                  content: `你好，我是你的文档助手。我已经阅读了你上传的文档，随时可以回答关于文档内容的问题，包括文字概念和图表含义。`,
                },
              ]
        )
      } catch (err: any) {
        console.error("[chat] load messages error:", err)
      }
    }

    loadMessages()
    return () => {
      cancelled = true
    }
  }, [sessionId])

  const scrollToBottom = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
  }, [])

  React.useLayoutEffect(() => {
    scrollToBottom()
  }, [messages, scrollToBottom])

  const handleSessionChange = (nextSessionId: string) => {
    if (!documentId) return
    router.push(
      `/chat?documentId=${encodeURIComponent(documentId)}&sessionId=${encodeURIComponent(nextSessionId)}`
    )
  }

  const handleCreateSession = async () => {
    if (!documentId) return
    try {
      const res = await fetch(`/api/documents/${documentId}/sessions`, {
        method: "POST",
      })
      if (!res.ok) throw new Error("创建会话失败")
      const data = await res.json()
      // Server may idempotently reuse an existing empty session — dedupe by id
      // so the sidebar order and identity stay stable.
      setSessions((prev) => {
        if (prev.some((s) => s.id === data.id)) return prev
        return [data, ...prev]
      })
      router.push(
        `/chat?documentId=${encodeURIComponent(documentId)}&sessionId=${encodeURIComponent(data.id)}`
      )
    } catch (err: any) {
      setError(err?.message || "创建会话失败")
    }
  }

  const handleDeleteSession = async (sid: string) => {
    if (!documentId) return
    try {
      const res = await fetch(`/api/sessions/${sid}`, { method: "DELETE" })
      if (!res.ok) throw new Error("删除会话失败")
      setSessions((prev) => prev.filter((s) => s.id !== sid))
      if (
        window.localStorage.getItem(getLastSessionStorageKey(documentId)) ===
        sid
      ) {
        window.localStorage.removeItem(getLastSessionStorageKey(documentId))
      }
      if (sessionId === sid) {
        router.push(`/chat?documentId=${encodeURIComponent(documentId)}`)
      }
    } catch (err: any) {
      setError(err?.message || "删除会话失败")
    }
  }

  const handleSend = async (text: string) => {
    if (!documentId || !sessionId) {
      setError("会话正在恢复中，请稍后再试")
      return
    }

    setError(null)
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: text,
    }
    const assistantId = `a_${Date.now()}`
    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: "assistant", content: "", isStreaming: true },
    ])
    setIsStreaming(true)

    const history = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content }))

    const body = {
      documentId,
      sessionId,
      messages: [...history, { role: "user", content: text }],
    }

    try {
      const abortController = new AbortController()
      abortControllerRef.current = abortController

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: abortController.signal,
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "请求失败" }))
        setError(data.error || "请求失败")
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, isStreaming: false } : m
          )
        )
        setIsStreaming(false)
        return
      }

      if (!res.body) {
        throw new Error("No response body")
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          if (buffer.trim()) {
            const events = parseSseEvents(buffer)
            applySseEvents(
              events,
              assistantId,
              setMessages,
              setError,
              setIsStreaming
            )
          }
          break
        }
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split("\n\n")
        if (parts.length > 1) {
          const complete = parts.slice(0, -1).join("\n\n")
          buffer = parts[parts.length - 1]
          const events = parseSseEvents(complete)
          applySseEvents(
            events,
            assistantId,
            setMessages,
            setError,
            setIsStreaming
          )
        }
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, isStreaming: false } : m
        )
      )
      setIsStreaming(false)
    } catch (err: any) {
      if (err.name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, isStreaming: false } : m
          )
        )
        setIsStreaming(false)
        return
      }
      console.error("[chat] error:", err)
      setError(err?.message || "发送失败")
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, isStreaming: false } : m
        )
      )
      setIsStreaming(false)
    }
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <GlobalNav />
      <div className="flex flex-1 overflow-hidden">
        <SessionSidebarDesktop
          documentId={documentId || ""}
          documentName={documentName}
          sessions={sessions}
          currentSessionId={sessionId}
          onSessionChange={handleSessionChange}
          onCreateSession={handleCreateSession}
          onDeleteSession={handleDeleteSession}
          loading={sessionsLoading}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card/70 px-3 backdrop-blur-md sm:px-4">
            <div className="flex items-center gap-2">
              <SessionSidebarMobile
                documentId={documentId || ""}
                documentName={documentName}
                sessions={sessions}
                currentSessionId={sessionId}
                onSessionChange={handleSessionChange}
                onCreateSession={handleCreateSession}
                onDeleteSession={handleDeleteSession}
                loading={sessionsLoading}
              />

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-full"
                      onClick={() => (window.location.href = "/library")}
                    />
                  }
                >
                  <ArrowLeft className="h-5 w-5" />
                </TooltipTrigger>
                <TooltipContent side="bottom">返回文档库</TooltipContent>
              </Tooltip>

              <div className="hidden h-6 w-px bg-border sm:block" />

              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="hidden min-w-0 sm:block">
                  <p className="truncate text-sm font-medium text-foreground">
                    {documentName || "当前文档"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {documentId || "未知文档"}
                  </p>
                </div>
              </div>

              <Badge variant="outline" className="text-xs sm:hidden">
                {documentId ? documentId.slice(0, 8) : "未知文档"}
              </Badge>
            </div>

            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-full"
                      onClick={handleCreateSession}
                    />
                  }
                >
                  <Plus className="h-5 w-5" />
                </TooltipTrigger>
                <TooltipContent side="bottom">新建对话</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div
            ref={scrollRef}
            className="custom-scrollbar flex-1 overflow-y-auto px-3 sm:px-6"
          >
            <div className="mx-auto max-w-3xl py-5">
              {messages.length === 0 && <EmptyState />}

              <div className="space-y-5">
                {messages.map((msg, idx) => (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: idx * 0.05 }}
                  >
                    {msg.role === "user" ? (
                      <UserBubble content={msg.content} />
                    ) : (
                      <AssistantBubble
                        content={msg.content}
                        images={msg.images}
                        isStreaming={msg.isStreaming}
                      />
                    )}
                  </motion.div>
                ))}
              </div>

              {error && (
                <div className="mt-4">
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                </div>
              )}

              <div className="h-5" />
            </div>
          </div>

          <ChatInput
            onSend={handleSend}
            disabled={isStreaming || !sessionId}
            placeholder={
              !sessionId
                ? "会话恢复中，请稍候..."
                : isStreaming
                  ? "AI 正在思考中..."
                  : "输入问题，Shift + Enter 换行"
            }
          />
        </div>
      </div>
    </div>
  )
}

function applySseEvents(
  events: { event: string; data: string }[],
  assistantId: string,
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  setError: React.Dispatch<React.SetStateAction<string | null>>,
  setIsStreaming: React.Dispatch<React.SetStateAction<boolean>>
) {
  for (const { event, data } of events) {
    try {
      const payload = JSON.parse(data)
      if (event === "message") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: m.content + (payload.content || "") }
              : m
          )
        )
      } else if (event === "images") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, images: payload.images || [] } : m
          )
        )
      } else if (event === "content_replace") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? (() => {
                  let newContent = m.content
                  for (const rep of payload.replacements || []) {
                    if (rep.searchText && rep.replacement) {
                      const search = new RegExp(
                        escapeRegExp(rep.searchText),
                        "g"
                      )
                      newContent = newContent.replace(search, rep.replacement)
                    }
                  }
                  return { ...m, content: newContent }
                })()
              : m
          )
        )
      } else if (event === "done") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, isStreaming: false } : m
          )
        )
        setIsStreaming(false)
      } else if (event === "error") {
        setError(payload.error || "流式响应中断")
        setIsStreaming(false)
      }
    } catch {
      // ignore malformed JSON
    }
  }
}

export default function ChatPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
          加载中...
        </div>
      }
    >
      <ChatPageInner />
    </Suspense>
  )
}
