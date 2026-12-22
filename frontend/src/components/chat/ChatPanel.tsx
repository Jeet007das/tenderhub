// A complete conversation surface: history, streaming answer, suggestions, model picker and
// composer. Used full-size by the assistant page and compact by the quick-assistant drawer.
import { useCallback, useState, type ReactNode } from "react"
import { Sparkles } from "lucide-react"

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

  const chat = useChat({ sessionId, modelKey: model, createSession, onSessionCreated })
  const prompts = tenderId ? TENDER_PROMPTS : GENERAL_PROMPTS
  const empty = !chat.loading && !chat.loadError && chat.messages.length === 0

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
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
            <div className={cn("flex flex-col items-center text-center", compact ? "pt-6" : "pt-[8vh]")}>
              <div className="relative mb-4">
                <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-primary to-saffron opacity-40 blur-xl" />
                <div className="relative grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-primary to-saffron text-primary-foreground shadow-lg">
                  <Sparkles className="size-6" />
                </div>
              </div>
              <h2 className={cn("font-semibold tracking-tight", compact ? "text-base" : "text-2xl")}>{emptyTitle}</h2>
              <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{emptyHint}</p>
              <div className={cn("mt-6 grid w-full gap-2", compact ? "grid-cols-1" : "sm:grid-cols-2")}>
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
          ) : (
            <MessageList messages={chat.messages} compact={compact} onFeedback={chat.feedback} onRetry={chat.retry} onNavigate={onNavigate} />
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
