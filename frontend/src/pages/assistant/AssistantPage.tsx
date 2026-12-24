// Full-page AI assistant: chat history on the left, the conversation on the right.
// /assistant?tender=<id> starts a chat about that tender.
import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Brain, FileText, History, Sparkles } from "lucide-react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"

import { useAgentMode } from "@/agent/useAgentMode"
import { AgentToggle } from "@/components/agent/AgentToggle"
import { ChatPanel } from "@/components/chat/ChatPanel"
import { MemoryDialog } from "@/components/chat/MemoryDialog"
import { SessionList } from "@/components/chat/SessionList"
import { chatKeys } from "@/components/chat/useChat"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, http } from "@/lib/api"
import type { ChatSession, TenderDetail } from "@/lib/types"

export default function AssistantPage() {
  const agentMode = useAgentMode()
  const { sessionId } = useParams()
  const [params] = useSearchParams()
  const tenderParam = params.get("tender")
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [historyOpen, setHistoryOpen] = useState(false)
  const sessions = useQuery({ queryKey: chatKeys.sessions, queryFn: () => http.get<ChatSession[]>("/ai/chat/sessions") })
  const current = sessions.data?.find((s) => s.id === sessionId)
  const tenderId = current?.tender_id ?? (sessionId ? null : tenderParam)
  const tender = useQuery({
    queryKey: ["tender", tenderId],
    queryFn: () => http.get<TenderDetail>(`/tenders/${tenderId}`),
    enabled: Boolean(tenderId),
    staleTime: 60_000,
  })

  // ?tender=<id>: open a chat scoped to that tender (once, even under StrictMode).
  const started = useRef<string | null>(null)
  const [starting, setStarting] = useState(false)
  useEffect(() => {
    if (!tenderParam || sessionId || started.current === tenderParam) return
    started.current = tenderParam
    setStarting(true)
    http
      .post<ChatSession>("/ai/chat/sessions", { tender_id: tenderParam })
      .then((s) => {
        qc.setQueryData<ChatSession[]>(chatKeys.sessions, (prev) => [s, ...(prev ?? []).filter((x) => x.id !== s.id)])
        navigate(`/assistant/${s.id}`, { replace: true })
      })
      .catch((e) => toast.error(e instanceof ApiError ? e.message : "Couldn't start a chat about this tender"))
      .finally(() => setStarting(false))
  }, [tenderParam, sessionId, navigate, qc])

  const onCreated = (s: ChatSession) => {
    qc.setQueryData<ChatSession[]>(chatKeys.sessions, (prev) => [s, ...(prev ?? []).filter((x) => x.id !== s.id)])
    navigate(`/assistant/${s.id}`)
  }

  const list = (
    <SessionList
      sessions={sessions.data ?? []}
      loading={sessions.isLoading}
      activeId={sessionId}
      onNew={() => {
        setHistoryOpen(false)
        navigate("/assistant")
      }}
      onDeleted={(id) => {
        toast.success("Chat deleted")
        if (id === sessionId) navigate("/assistant", { replace: true })
      }}
      onPick={() => setHistoryOpen(false)}
    />
  )

  return (
    <div className="-mx-4 -my-6 flex h-[calc(100svh-4rem)] min-h-[520px] overflow-hidden md:-mx-8">
      <aside className="hidden w-72 shrink-0 border-r bg-sidebar/50 md:block">{list}</aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4 md:px-6">
          <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Chat history">
                <History />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-80 p-0">
              <SheetHeader className="border-b">
                <SheetTitle>Chats</SheetTitle>
              </SheetHeader>
              {list}
            </SheetContent>
          </Sheet>
          <div className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-primary to-saffron text-primary-foreground">
            <Sparkles className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{current?.title ?? (sessionId ? "Chat" : "New chat")}</h1>
            <p className="truncate text-xs text-muted-foreground">
              {current ? `${current.message_count} messages · ${current.model_key}` : "TenderHub assistant · cites its sources"}
            </p>
          </div>
          {tenderId && (
            <Badge asChild variant="secondary" className="hidden max-w-72 gap-1.5 sm:inline-flex">
              <Link to={`/tenders/${tenderId}`}>
                <FileText className="size-3" />
                <span className="truncate">{tender.data ? `${tender.data.reference_no} · ${tender.data.title}` : "Tender context"}</span>
              </Link>
            </Badge>
          )}
          <AgentToggle mode={agentMode} />
          <MemoryDialog
            trigger={
              <Button variant="ghost" size="sm" aria-label="Memory: what the assistant remembers about you">
                <Brain /> <span className="hidden sm:inline">Memory</span>
              </Button>
            }
          />
        </header>
        {starting ? (
          <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
            <span className="flex items-center gap-2">
              <Spinner /> Preparing a chat about this tender…
            </span>
          </div>
        ) : (
          <ChatPanel
            sessionId={sessionId}
            sessionModelKey={current?.model_key}
            tenderId={tenderId}
            onSessionCreated={onCreated}
            emptyTitle={tenderId ? "Ask about this tender" : undefined}
            emptyHint={
              tender.data
                ? `I've got ${tender.data.reference_no} open: “${tender.data.title}”. Ask about scope, eligibility, dates or documents.`
                : undefined
            }
          />
        )}
      </section>
    </div>
  )
}
