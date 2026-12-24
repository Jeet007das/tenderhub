// A complete conversation surface: history, streaming answer, suggestions, model picker and
// composer. Used full-size by the assistant page and compact by the quick-assistant drawer.
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { Sparkles } from "lucide-react"

import { useAgentMode } from "@/agent/useAgentMode"
import { ErrorState } from "@/components/common/States"
import { Skeleton } from "@/components/ui/skeleton"
import { http } from "@/lib/api"
import type { ChatSession } from "@/lib/types"
import { cn } from "@/lib/utils"

import { Composer } from "./Composer"
import { MessageList } from "./MessageList"
import { defaultModelKey, useModels } from "./models"
import { ModelPicker } from "./ModelPicker"
import { GENERAL_PROMPTS, TENDER_PROMPTS } from "./suggestions"
import { useChat } from "./useChat"

export function ChatPanel({
  sessionId,
  sessionModelKey,
  tenderId,
  onSessionCreated,
  compact,
  emptyTitle = "How can I help with tenders today?",
  emptyHint = "I search live tenders, read their documents and explain procurement rules. I cite my sources.",
  footer,
  onNavigate,
  className,
}: {
  sessionId?: string | null
  sessionModelKey?: string | null
  tenderId?: string | null
  onSessionCreated?: (session: ChatSession) => void
  compact?: boolean
  emptyTitle?: string
  emptyHint?: ReactNode
  footer?: ReactNode
  /** Called when a citation link navigates away (the drawer closes itself). */
  onNavigate?: () => void
  className?: string
}) {
  const { data: models } = useModels()
  // The user's pick wins, then the session's model, then the server default.
  const [picked, setModel] = useState<string | null>(null)
  const model = picked ?? sessionModelKey ?? defaultModelKey(models)

  const createSession = useCallback(
    (first: string) =>
      http.post<ChatSession>("/ai/chat/sessions", {
        title: first.length > 60 ? `${first.slice(0, 57)}…` : first,
        model_key: model ?? undefined,
        tender_id: tenderId ?? undefined,
      }),
    [model, tenderId],
  )

  // The UI agent, for users who may use it and haven't paused it: the bot check starts quietly in the background.
  const agentMode = useAgentMode({ warmUp: true })
  const agent = useMemo(
    () => ({ active: agentMode.active, verified: agentMode.verified, manifest: agentMode.manifest }),
    [agentMode.active, agentMode.verified, agentMode.manifest],
  )
  const chat = useChat({ sessionId, modelKey: model, createSession, onSessionCreated, agent })
  const prompts = tenderId ? TENDER_PROMPTS : GENERAL_PROMPTS
  const empty = !chat.loading && !chat.loadError && chat.messages.length === 0

  return (
    <div data-agent-chat className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className={cn("min-h-0 flex-1 overflow-y-auto", compact ? "px-4 py-4" : "px-4 py-6 md:px-8")}>
        <div className={cn("mx-auto w-full", !compact && "max-w-3xl")}>
          {chat.loading ? (
            <div className="space-y-6" aria-busy="true">
              <Skeleton className="ml-auto h-10 w-2/3 rounded-2xl" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="ml-auto h-10 w-1/2 rounded-2xl" />
            </div>
          ) : chat.loadError ? (
            <ErrorState error={chat.loadError} />
          ) : empty ? (
            compact ? (
              // The small window: a one-line intro and short suggestion cards, so it fits without scrolling.
              <div>
                <div className="flex items-start gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary to-saffron text-primary-foreground shadow-md shadow-primary/20">
                    <Sparkles className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold tracking-tight">{emptyTitle}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">{emptyHint}</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-1.5">
                  {prompts.map((p) => (
                    <button
                      key={p.title}
                      type="button"
                      onClick={() => void chat.send(p.prompt)}
                      title={p.prompt}
                      className="group min-w-0 rounded-lg border bg-card px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                    >
                      <p className="text-[11px] font-semibold text-primary">{p.title}</p>
                      <p className="truncate text-xs text-muted-foreground group-hover:text-foreground">{p.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center pt-[8vh] text-center">
                <div className="relative mb-4">
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-primary to-saffron opacity-40 blur-xl" />
                  <div className="relative grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-primary to-saffron text-primary-foreground shadow-lg">
                    <Sparkles className="size-6" />
                  </div>
                </div>
                <h2 className="text-2xl font-semibold tracking-tight">{emptyTitle}</h2>
                <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{emptyHint}</p>
                <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                  {prompts.map((p) => (
                    <button
                      key={p.title}
                      type="button"
                      onClick={() => void chat.send(p.prompt)}
                      className="group rounded-xl border bg-card p-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5"
                    >
                      <p className="text-xs font-semibold text-primary">{p.title}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground group-hover:text-foreground">{p.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            )
          ) : (
            <MessageList
              messages={chat.messages}
              compact={compact}
              onFeedback={chat.feedback}
              onRetry={chat.retry}
              onNavigate={onNavigate}
              onAgentRespond={(id, decision) => void chat.respond(id, decision)}
            />
          )}
        </div>
      </div>
      <div className={cn("shrink-0 border-t bg-background/80 backdrop-blur", compact ? "p-3" : "px-4 py-3 md:px-8")}>
        <div className={cn("mx-auto w-full space-y-1.5", !compact && "max-w-3xl")}>
          <Composer
            onSend={(t) => void chat.send(t)}
            onStop={chat.stop}
            streaming={chat.streaming}
            disabled={chat.loading}
            autoFocus={!compact}
            compact={compact}
            placeholder={chat.question ? "Answer the agent…" : agentMode.active ? "Ask, or tell the agent what to do…" : undefined}
            toolbar={<ModelPicker value={model} onChange={setModel} disabled={chat.streaming} />}
          />
          {footer ?? (
            <p className="text-center text-[11px] text-muted-foreground">
              AI answers can be wrong. Check important details against the tender documents.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
