// Chat history sidebar: grouped by recency, with search, inline rename and delete.
import { useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { isToday, isYesterday, subDays } from "date-fns"
import { FileText, MessageSquare, MoreHorizontal, Pencil, Search, SquarePen, Trash2 } from "lucide-react"
import { Link } from "react-router"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { ControlledConfirm } from "@/components/wizard/ControlledConfirm"
import { ApiError, http } from "@/lib/api"
import { fromNow } from "@/lib/format"
import type { ChatSession } from "@/lib/types"
import { cn } from "@/lib/utils"

import { chatKeys } from "./useChat"

function groupOf(iso: string): string {
  const d = new Date(iso)
  if (isToday(d)) return "Today"
  if (isYesterday(d)) return "Yesterday"
  if (d > subDays(new Date(), 7)) return "Previous 7 days"
  if (d > subDays(new Date(), 30)) return "Previous 30 days"
  return "Older"
}

export function SessionList({
  sessions,
  loading,
  activeId,
  onNew,
  onDeleted,
  onPick,
}: {
  sessions: ChatSession[]
  loading: boolean
  activeId?: string
  onNew: () => void
  onDeleted: (id: string) => void
  onPick?: () => void
}) {
  const [q, setQ] = useState("")
  const groups = useMemo(() => {
    const filtered = sessions
      .filter((s) => s.title.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    const out = new Map<string, ChatSession[]>()
    for (const s of filtered) {
      const g = groupOf(s.updated_at)
      out.set(g, [...(out.get(g) ?? []), s])
    }
    return [...out.entries()]
  }, [sessions, q])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 p-3">
        <Button onClick={onNew} className="w-full justify-start shadow-sm">
          <SquarePen /> New chat
        </Button>
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput aria-label="Search chats" name="chat_search" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
        </InputGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Chat history" className="space-y-4 px-2 pb-4">
          {loading &&
            Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="mx-1 h-9" />)}
          {!loading && groups.length === 0 && (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">{q ? "No chats match." : "Your conversations appear here."}</p>
          )}
          {groups.map(([label, items]) => (
            <div key={label} className="space-y-0.5">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
              {items.map((s) => (
                <SessionItem key={s.id} session={s} active={s.id === activeId} onDeleted={onDeleted} onPick={onPick} />
              ))}
            </div>
          ))}
        </nav>
      </ScrollArea>
    </div>
  )
}

function SessionItem({
  session: s,
  active,
  onDeleted,
  onPick,
}: {
  session: ChatSession
  active: boolean
  onDeleted: (id: string) => void
  onPick?: () => void
}) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(s.title)
  const [confirm, setConfirm] = useState(false)

  const rename = async () => {
    const next = title.trim()
    setEditing(false)
    if (!next || next === s.title) return setTitle(s.title)
    qc.setQueryData<ChatSession[]>(chatKeys.sessions, (prev) => prev?.map((x) => (x.id === s.id ? { ...x, title: next } : x)))
    try {
      await http.patch(`/ai/chat/sessions/${s.id}`, { title: next })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't rename the chat")
      void qc.invalidateQueries({ queryKey: chatKeys.sessions })
    }
  }

  if (editing)
    return (
      <Input
        autoFocus
        aria-label="Chat title"
        name="chat_title"
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => void rename()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void rename()
          if (e.key === "Escape") {
            setTitle(s.title)
            setEditing(false)
          }
        }}
        className="h-9"
      />
    )

  return (
    <div className={cn("group relative flex items-center rounded-lg transition-colors", active ? "bg-primary/10 text-primary" : "hover:bg-muted")}>
      <Link
        to={`/assistant/${s.id}`}
        onClick={onPick}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-sm"
        title={`${s.title} · ${fromNow(s.updated_at)}`}
      >
        {s.tender_id ? <FileText className="size-3.5 shrink-0 opacity-60" /> : <MessageSquare className="size-3.5 shrink-0 opacity-60" />}
        <span className="truncate">{s.title || "Untitled chat"}</span>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Options for ${s.title}`}
            className="mr-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ControlledConfirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this chat?"
        description={`“${s.title}” and its messages are deleted.`}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          try {
            await http.del(`/ai/chat/sessions/${s.id}`)
            qc.setQueryData<ChatSession[]>(chatKeys.sessions, (prev) => prev?.filter((x) => x.id !== s.id))
            onDeleted(s.id)
          } catch (e) {
            toast.error(e instanceof ApiError ? e.message : "Couldn't delete the chat")
          }
        }}
      />
    </div>
  )
}
