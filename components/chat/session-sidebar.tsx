"use client"

import * as React from "react"
import Link from "next/link"
import { motion, AnimatePresence } from "framer-motion"
import {
  FileText,
  Plus,
  Trash2,
  PanelLeftClose,
  PanelLeft,
  ChevronLeft,
  MessageSquare,
  MoreHorizontal,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export interface Session {
  id: string
  title: string | null
  updated_at: string
  created_at?: string
  message_count?: number
}

interface SessionSidebarProps {
  documentId: string
  documentName: string
  sessions: Session[]
  currentSessionId: string | null
  onSessionChange: (sessionId: string) => void
  onCreateSession: () => void
  onDeleteSession: (sessionId: string) => void
  loading?: boolean
  className?: string
}

function sortSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    const aTime = new Date(a.created_at || a.updated_at).getTime()
    const bTime = new Date(b.created_at || b.updated_at).getTime()
    return bTime - aTime
  })
}

function getDisplayTitle(session: Session, allSessions: Session[]): string {
  if (session.title && !session.title.match(/^对话\d+$/)) {
    return session.title
  }
  // 按创建时间升序排列，最早的编号为 1，越新的编号越大
  const sortedByCreatedAsc = [...allSessions].sort((a, b) => {
    const aTime = new Date(a.created_at || a.updated_at).getTime()
    const bTime = new Date(b.created_at || b.updated_at).getTime()
    return aTime - bTime
  })
  const index = sortedByCreatedAsc.findIndex((s) => s.id === session.id)
  return `对话${index + 1}`
}

export function SessionSidebarDesktop({
  documentId,
  documentName,
  sessions,
  currentSessionId,
  onSessionChange,
  onCreateSession,
  onDeleteSession,
  loading,
  className,
}: SessionSidebarProps) {
  const [collapsed, setCollapsed] = React.useState(false)
  const sortedSessions = React.useMemo(() => sortSessions(sessions), [sessions])

  return (
    <aside
      className={cn(
        "hidden h-full shrink-0 flex-col border-r border-border bg-card/50 transition-all duration-300 md:flex",
        collapsed ? "w-16" : "w-72",
        className
      )}
    >
      <div className="flex h-14 items-center justify-between border-b border-border px-3">
        {!collapsed && (
          <Link
            href="/library"
            className="flex items-center gap-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="truncate">返回文档库</span>
          </Link>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn("ml-auto", collapsed && "mx-auto")}
                onClick={() => setCollapsed((c) => !c)}
              />
            }
          >
            {collapsed ? (
              <PanelLeft className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </TooltipTrigger>
          <TooltipContent side="right">
            {collapsed ? "展开侧边栏" : "收起侧边栏"}
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Document info card */}
      <div className={cn("border-b border-border p-4", collapsed && "p-3")}>
        <div
          className={cn(
            "flex items-center gap-3 rounded-xl bg-muted/60 p-3",
            collapsed && "justify-center p-2"
          )}
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-background">
            <FileText className="h-5 w-5 text-muted-foreground" />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">
                {documentName || "当前文档"}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {documentId ? `${documentId.slice(0, 8)}...` : "—"}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Sessions list */}
      <ScrollArea className="session-list-scroll flex-1">
        <div className={cn("py-2", collapsed ? "px-1.5" : "px-3")}>
          {!collapsed && (
            <p className="mb-2 px-1 text-xs font-medium tracking-wider text-muted-foreground uppercase">
              会话列表
            </p>
          )}
          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={cn(
                    "h-9 animate-pulse rounded-lg bg-muted",
                    collapsed ? "mx-auto w-10" : "w-full"
                  )}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {sortedSessions.map((session) => (
                <SessionItem
                  key={session.id}
                  session={session}
                  displayTitle={getDisplayTitle(session, sortedSessions)}
                  isActive={session.id === currentSessionId}
                  collapsed={collapsed}
                  onClick={() => onSessionChange(session.id)}
                  onDelete={() => onDeleteSession(session.id)}
                />
              ))}
            </div>
          )}
        </div>
      </ScrollArea>

      <Separator />

      {/* New session button */}
      <div className={cn("p-3", collapsed && "flex justify-center")}>
        <Button
          variant="outline"
          className={cn(
            "w-full gap-2",
            collapsed && "h-9 w-9 justify-center p-0"
          )}
          onClick={onCreateSession}
        >
          <Plus className="h-4 w-4" />
          {!collapsed && "新建会话"}
        </Button>
      </div>
    </aside>
  )
}

function SessionItem({
  session,
  displayTitle,
  isActive,
  collapsed,
  onClick,
  onDelete,
}: {
  session: Session
  displayTitle?: string
  isActive: boolean
  collapsed: boolean
  onClick: () => void
  onDelete: () => void
}) {
  const [showActions, setShowActions] = React.useState(false)
  const titleText = displayTitle || session.title || "新对话"

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              onClick={onClick}
              className={cn(
                "mx-auto flex h-9 w-10 items-center justify-center rounded-lg transition-colors",
                isActive
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              )}
            />
          }
        >
          <MessageSquare className="h-4 w-4" />
        </TooltipTrigger>
        <TooltipContent side="right">
          {titleText}
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <div
      className="group relative"
      onMouseEnter={() => setShowActions(true)}
      onMouseLeave={() => setShowActions(false)}
    >
      <button
        onClick={onClick}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors",
          isActive
            ? "bg-muted font-medium text-foreground"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        )}
      >
        <MessageSquare className="h-4 w-4 shrink-0" />
        <span className="flex-1 truncate">{titleText}</span>
      </button>

      <AnimatePresence>
        {showActions && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="absolute top-1/2 right-1.5 -translate-y-1/2"
          >
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  />
                }
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={onDelete}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  删除会话
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function SessionSidebarMobile({
  documentId,
  documentName,
  sessions,
  currentSessionId,
  onSessionChange,
  onCreateSession,
  onDeleteSession,
  loading,
}: SessionSidebarProps) {
  const [open, setOpen] = React.useState(false)
  const sortedSessions = React.useMemo(() => sortSessions(sessions), [sessions])

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground md:hidden">
        <PanelLeft className="h-5 w-5" />
      </SheetTrigger>
      <SheetContent side="left" className="w-80 p-0">
        <SheetHeader className="border-b border-border p-4">
          <SheetTitle className="flex items-center gap-2 text-base">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted">
              <FileText className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">
                {documentName || "当前文档"}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {documentId ? `${documentId.slice(0, 8)}...` : "—"}
              </p>
            </div>
          </SheetTitle>
        </SheetHeader>

        <ScrollArea className="session-list-scroll h-[calc(100vh-12rem)]">
          <div className="p-4">
            <p className="mb-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
              会话列表
            </p>
            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-10 w-full animate-pulse rounded-lg bg-muted"
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {sortedSessions.map((session) => (
                  <div
                    key={session.id}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors"
                  >
                    <button
                      onClick={() => {
                        onSessionChange(session.id)
                        setOpen(false)
                      }}
                      className={cn(
                        "flex flex-1 items-center gap-2 truncate text-left",
                        session.id === currentSessionId
                          ? "font-medium text-foreground"
                          : "text-muted-foreground"
                      )}
                    >
                      <MessageSquare className="h-4 w-4 shrink-0" />
                      <span className="truncate">
                        {getDisplayTitle(session, sortedSessions)}
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => onDeleteSession(session.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </ScrollArea>

        <div className="absolute right-0 bottom-0 left-0 border-t border-border bg-background p-4">
          <Button className="w-full gap-2" onClick={onCreateSession}>
            <Plus className="h-4 w-4" />
            新建会话
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
