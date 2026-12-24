// Conversation transcript: user bubbles, assistant answers with tool-call chips, citations,
// copy and thumbs feedback. Sticks to the bottom while an answer streams.
import { useEffect, useRef, useState } from "react"
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Bot,
  CalendarClock,
  Check,
  Copy,
  FileText,
  Globe,
  Landmark,
  ListTree,
  Loader2,
  MapPinned,
  MessageSquareQuote,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router"
import { toast } from "sonner"

import { AgentActivity } from "@/components/agent/AgentActivity"
import { UserAvatar } from "@/components/common/UserAvatar"
import { Button } from "@/components/ui/button"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { openDocument } from "@/components/wizard/documents"
import { useAuth } from "@/lib/auth"
import { titleCase } from "@/lib/format"
import type { Citation, ToolCall } from "@/lib/types"
import { cn } from "@/lib/utils"

import type { UiMessage } from "./chatReducer"
import { ChatMarkdown } from "./ChatMarkdown"
import { ChatUi } from "./ChatUi"

const TOOLS: Record<string, { icon: LucideIcon; running: string; done: string }> = {
  search_tenders: { icon: Search, running: "Searching tenders…", done: "Searched tenders" },
  get_tender: { icon: FileText, running: "Reading the tender…", done: "Read the tender" },
  tender_metrics: { icon: BarChart3, running: "Crunching metrics…", done: "Crunched metrics" },
  closing_soon: { icon: CalendarClock, running: "Checking deadlines…", done: "Checked deadlines" },
  list_states: { icon: MapPinned, running: "Listing states…", done: "Listed states" },
  list_domains: { icon: ListTree, running: "Listing domains…", done: "Listed domains" },
  my_bids: { icon: Landmark, running: "Checking your bids…", done: "Checked your bids" },
  market_insights: { icon: BarChart3, running: "Analysing the market…", done: "Analysed the market" },
  tender_clarifications: { icon: MessageSquareQuote, running: "Reading clarifications…", done: "Read clarifications" },
  add_to_watchlist: { icon: Star, running: "Adding to watchlist…", done: "Added to watchlist" },
  retrieve: { icon: BookOpen, running: "Searching the knowledge base…", done: "Searched the knowledge base" },
  knowledge_search: { icon: BookOpen, running: "Searching the knowledge base…", done: "Searched the knowledge base" },
  ui_agent: { icon: Bot, running: "Agent is working…", done: "Agent worked in the app" },
  render_chart: { icon: BarChart3, running: "Drawing the chart…", done: "Drew a chart" },
}

export function ToolChip({ tool }: { tool: ToolCall }) {
  const meta = TOOLS[tool.name]
  const Icon = meta?.icon ?? Wrench
  const label =
    tool.status === "started" ? (meta?.running ?? `Running ${titleCase(tool.name)}…`) : (meta?.done ?? titleCase(tool.name))
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
        tool.status === "started" && "border-primary/30 bg-primary/5 text-primary",
        tool.status === "finished" && "bg-muted/50 text-muted-foreground",
        tool.status === "failed" && "border-destructive/30 bg-destructive/5 text-destructive",
      )}
      title={tool.summary || undefined}
    >
      {tool.status === "started" ? (
        <Loader2 className="size-3 animate-spin" />
      ) : tool.status === "failed" ? (
        <X className="size-3" />
      ) : (
        <Icon className="size-3" />
      )}
      <span className="font-medium">{label}</span>
      {tool.summary && tool.status !== "started" && <span className="truncate opacity-80">· {tool.summary}</span>}
      {tool.duration_ms != null && tool.status === "finished" && <span className="opacity-60 tabular">{(tool.duration_ms / 1000).toFixed(1)}s</span>}
    </span>
  )
}

export function CitationChip({ citation, index, onNavigate }: { citation: Citation; index: number; onNavigate?: () => void }) {
  const Icon = citation.type === "tender" ? FileText : citation.type === "document" ? BookOpen : Globe
  const cls =
    "inline-flex max-w-64 items-center gap-1.5 rounded-lg border bg-card px-2 py-1 text-xs transition-colors hover:border-primary/40 hover:bg-primary/5"
  const body = (
    <>
      <span className="grid size-4 shrink-0 place-items-center rounded bg-primary/10 text-[10px] font-semibold text-primary tabular">{index + 1}</span>
      <Icon className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{citation.title}</span>
    </>
  )
  const trigger =
    citation.type === "tender" ? (
      <Link to={`/tenders/${citation.id}`} className={cls} onClick={onNavigate}>
        {body}
      </Link>
    ) : citation.type === "document" ? (
      <button type="button" className={cls} onClick={() => void openDocument(citation.id)}>
        {body}
      </button>
    ) : citation.url ? (
      <a href={citation.url} target="_blank" rel="noopener noreferrer" className={cls}>
        {body}
      </a>
    ) : (
      <span className={cls}>{body}</span>
    )
  if (!citation.snippet) return trigger
  return (
    <HoverCard openDelay={250}>
      <HoverCardTrigger asChild>{trigger}</HoverCardTrigger>
      <HoverCardContent className="w-80 text-xs">
        <p className="mb-1 font-semibold">{citation.title}</p>
        <p className="line-clamp-6 text-muted-foreground">{citation.snippet}</p>
      </HoverCardContent>
    </HoverCard>
  )
}

function Thinking() {
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground" aria-label="Thinking">
      <span className="size-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.3s]" />
      <span className="size-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.15s]" />
      <span className="size-1.5 animate-bounce rounded-full bg-primary" />
    </span>
  )
}

function AssistantMessage({
  message,
  compact,
  onFeedback,
  onRetry,
  onNavigate,
  onAgentRespond,
}: {
  message: UiMessage
  compact?: boolean
  onFeedback: (id: string, rating: 1 | -1) => void
  onRetry: () => void
  onNavigate?: () => void
  onAgentRespond?: (messageId: string, decision: "approve" | "reject") => void
}) {
  const [copied, setCopied] = useState(false)
  const streaming = message.status === "streaming"
  const persisted = !message.id.startsWith("local-")
  // An agent answer shows its run in the activity panel, not as a tool chip.
  const tools = message.agent ? message.tool_calls.filter((t) => t.name !== "ui_agent") : message.tool_calls
  return (
    <div className="group flex gap-3">
      <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-saffron text-primary-foreground shadow-sm">
        <Sparkles className="size-3.5" />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        {message.agent && (
          <AgentActivity run={message.agent} onRespond={onAgentRespond ? (d) => onAgentRespond(message.id, d) : undefined} />
        )}
        {tools.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tools.map((t, i) => (
              <ToolChip key={`${t.name}${i}`} tool={t} />
            ))}
          </div>
        )}
        {message.content ? (
          <div className={cn(streaming && "[&>div>*:last-child]:after:ml-0.5 [&>div>*:last-child]:after:animate-pulse [&>div>*:last-child]:after:content-['▍']")}>
            <ChatMarkdown content={message.content} />
          </div>
        ) : streaming && !message.agent ? (
          <Thinking />
        ) : null}
        {message.ui && message.ui.length > 0 && <ChatUi items={message.ui} compact={compact} onNavigate={onNavigate} />}
        {message.status === "stopped" && <p className="text-xs text-muted-foreground">Stopped.</p>}
        {message.status === "error" && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <AlertCircle className="size-4" /> {message.error}
            <Button type="button" size="xs" variant="outline" onClick={onRetry} className="ml-auto">
              <RotateCcw /> Retry
            </Button>
          </div>
        )}
        {message.citations.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Sources</p>
            <div className="flex flex-wrap gap-1.5">
              {message.citations.map((c, i) => (
                <CitationChip key={`${c.type}${c.id}${i}`} citation={c} index={i} onNavigate={onNavigate} />
              ))}
            </div>
          </div>
        )}
        {message.status === "done" && message.content && (
          <div
            className={cn(
              "flex items-center gap-0.5 text-muted-foreground transition-opacity",
              !compact && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
              message.feedback != null && "opacity-100",
            )}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Copy answer"
              onClick={async () => {
                await navigator.clipboard.writeText(message.content)
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
            {persisted && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Helpful"
                  aria-pressed={message.feedback === 1}
                  className={cn(message.feedback === 1 && "text-success")}
                  onClick={() => {
                    onFeedback(message.id, 1)
                    toast.success("Thanks for the feedback")
                  }}
                >
                  <ThumbsUp />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Not helpful"
                  aria-pressed={message.feedback === -1}
                  className={cn(message.feedback === -1 && "text-destructive")}
                  onClick={() => {
                    onFeedback(message.id, -1)
                    toast("Thanks. We'll use this to improve answers.")
                  }}
                >
                  <ThumbsDown />
                </Button>
              </>
            )}
            {message.model_key && <span className="ml-1.5 text-[11px]">{message.model_key}</span>}
            {message.latency_ms != null && <span className="ml-1.5 text-[11px] tabular">· {(message.latency_ms / 1000).toFixed(1)}s</span>}
          </div>
        )}
      </div>
    </div>
  )
}

export function MessageList({
  messages,
  compact,
  onFeedback,
  onRetry,
  onNavigate,
  onAgentRespond,
}: {
  messages: UiMessage[]
  compact?: boolean
  onFeedback: (id: string, rating: 1 | -1) => void
  onRetry: () => void
  onNavigate?: () => void
  /** Approve or reject what a waiting agent run asked for. */
  onAgentRespond?: (messageId: string, decision: "approve" | "reject") => void
}) {
  const { user } = useAuth()
  const end = useRef<HTMLDivElement>(null)
  const last = messages[messages.length - 1]
  const lastLength = last?.content.length ?? 0
  const lastTools = last?.tool_calls.length ?? 0
  const lastUi = last?.ui?.length ?? 0
  const lastAgent = last?.agent ? `${last.agent.phase}${last.agent.tools.length}.${last.agent.logs.length}.${last.agent.plan?.steps.length ?? 0}` : ""

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: messages.length && lastLength < 40 ? "smooth" : "auto" })
  }, [messages.length, lastLength, lastTools, lastAgent, lastUi])

  return (
    <div className={cn("space-y-6", compact && "space-y-5")} role="log" aria-live="polite" aria-relevant="additions">
      {messages.map((m) =>
        m.role === "user" ? (
          <div key={m.id} className="flex justify-end gap-3">
            <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-primary px-4 py-2.5 text-sm whitespace-pre-wrap text-primary-foreground shadow-sm">
              {m.content}
            </div>
            {!compact && <UserAvatar name={user?.full_name} documentId={user?.avatar_document_id} className="size-7" />}
          </div>
        ) : (
          <AssistantMessage
            key={m.id}
            message={m}
            compact={compact}
            onFeedback={onFeedback}
            onRetry={onRetry}
            onNavigate={onNavigate}
            onAgentRespond={onAgentRespond}
          />
        ),
      )}
      <div ref={end} />
    </div>
  )
}
