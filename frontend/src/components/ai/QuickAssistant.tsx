// Floating "Ask AI" launcher (bottom-right) that opens a compact chat window in the same corner.
// Hidden without ai.chat or the ai_chat feature, and on the full assistant page.
// On a tender page, new chats carry that tender as context. ⌘J / Ctrl+J toggles it.
// The UI agent's chat follows it: a run started on the assistant page continues here once it moves the page.
import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Brain, Maximize2, Sparkles, SquarePen, X } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { Link, useLocation, useNavigate } from "react-router"

import { useActiveRun } from "@/agent/store"
import { useAgentMode } from "@/agent/useAgentMode"
import { AgentToggle } from "@/components/agent/AgentToggle"
import { ChatPanel } from "@/components/chat/ChatPanel"
import { MemoryDialog } from "@/components/chat/MemoryDialog"
import { chatKeys } from "@/components/chat/useChat"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAuth } from "@/lib/auth"
import type { ChatSession } from "@/lib/types"
import { cn } from "@/lib/utils"

const STORAGE_KEY = "th_quick_chat"
const TENDER_PATH = /^\/tenders\/([0-9a-f-]{36})(?:\/|$)/i
/** Pages with a sticky action bar at the bottom: lift the button above it. */
const RAISED = [/^\/manage\/tenders\/(new|[^/]+\/edit)/, /^\/bids\/[^/]+/]

function readStored(): { sessionId: string; tenderId: string | null } | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as { sessionId: string; tenderId: string | null }) : null
  } catch {
    return null
  }
}

export function QuickAssistant() {
  const { can, feature } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [stored, setStored] = useState(readStored)
  const windowRef = useRef<HTMLDivElement>(null)
  const enabled = can("ai.chat") && feature("ai_chat")
  const onAssistantPage = location.pathname.startsWith("/assistant")
  const tenderId = TENDER_PATH.exec(location.pathname)?.[1] ?? null
  const raised = RAISED.some((r) => r.test(location.pathname))

  const agentMode = useAgentMode()
  const runChat = useActiveRun()?.chatId ?? null

  // A chat started on another tender's page doesn't follow you to this one (the agent's chat does).
  const sessionId =
    stored && (stored.tenderId === null || stored.tenderId === tenderId || stored.sessionId === runChat) ? stored.sessionId : null

  const remember = (value: { sessionId: string; tenderId: string | null } | null) => setStored(value)

  // The agent moved the page away from the assistant page (or works in a chat this window isn't showing):
  // open its chat here so its progress stays in view. Once per run chat, so closing the window keeps it closed.
  const [adopted, setAdopted] = useState<string | null>(null)
  const handoff = enabled && !onAssistantPage ? runChat : null
  if (handoff && handoff !== adopted) {
    setAdopted(handoff)
    if (stored?.sessionId !== handoff) {
      setStored({ sessionId: handoff, tenderId: null })
      setOpen(true)
    }
  }

  useEffect(() => {
    try {
      if (stored) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
      else sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      /* storage unavailable: keep it in memory */
    }
  }, [stored])

  useEffect(() => {
    if (!enabled || onAssistantPage) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [enabled, onAssistantPage])

  if (!enabled || onAssistantPage) return null

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => setOpen(true)}
            data-agent-overlay
            aria-label="Ask the AI assistant"
            aria-haspopup="dialog"
            className={cn(
              "group fixed right-5 z-40 flex items-center gap-2 rounded-full bg-gradient-to-br from-primary via-primary to-saffron p-3.5 text-primary-foreground shadow-xl shadow-primary/30 transition-all duration-300",
              "hover:scale-105 hover:shadow-2xl hover:shadow-primary/40 focus-visible:ring-4 focus-visible:ring-ring/50 focus-visible:outline-none md:right-6",
              raised ? "bottom-24" : "bottom-5 md:bottom-6",
              open && "pointer-events-none scale-90 opacity-0",
            )}
          >
            <span className="absolute inset-0 -z-10 animate-ping rounded-full bg-primary/30 [animation-duration:3s]" aria-hidden />
            <Sparkles className="size-5 transition-transform group-hover:rotate-12" />
            <span className="hidden pr-1 text-sm font-semibold lg:inline">Ask AI</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="left">
          Ask AI <Kbd>⌘J</Kbd>
        </TooltipContent>
      </Tooltip>

      {/* A small chat window in the launcher's corner: no backdrop, and the page stays visible and usable. */}
      <DialogPrimitive.Root open={open} onOpenChange={setOpen} modal={false}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            ref={windowRef}
            data-agent-overlay
            onInteractOutside={(e) => e.preventDefault()}
            onOpenAutoFocus={(e) => {
              e.preventDefault()
              windowRef.current?.querySelector<HTMLTextAreaElement>("textarea[name=message]")?.focus()
            }}
            className={cn(
              "fixed right-4 z-50 flex w-[calc(100vw-2rem)] origin-bottom-right flex-col overflow-hidden rounded-2xl border bg-popover text-sm text-popover-foreground shadow-2xl shadow-primary/10 sm:w-[400px] md:right-6",
              raised ? "bottom-24 h-[min(560px,calc(100dvh-7.5rem))]" : "bottom-4 h-[min(560px,calc(100dvh-2rem))] md:bottom-6",
              "duration-200 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-open:slide-in-from-bottom-4 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:slide-out-to-bottom-4",
            )}
          >
            <div className="flex shrink-0 items-center gap-2.5 border-b bg-hero px-3 py-2.5">
              <div className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-primary to-saffron text-primary-foreground shadow-md">
                <Sparkles className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="font-heading text-sm font-semibold">TenderHub assistant</DialogPrimitive.Title>
                <DialogPrimitive.Description className="truncate text-xs text-muted-foreground">
                  {tenderId ? "Answers about the tender you're viewing" : "Search tenders, rules and your bids"}
                </DialogPrimitive.Description>
              </div>
              <AgentToggle mode={agentMode} />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={() => remember(null)} disabled={!sessionId}>
                    <SquarePen />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>New chat</TooltipContent>
              </Tooltip>
              <MemoryDialog
                trigger={
                  <Button variant="ghost" size="icon-sm" aria-label="Memory" title="Memory: what the assistant remembers">
                    <Brain />
                  </Button>
                }
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" asChild aria-label="Open the full assistant">
                    <Link
                      to={sessionId ? `/assistant/${sessionId}` : tenderId ? `/assistant?tender=${tenderId}` : "/assistant"}
                      onClick={() => setOpen(false)}
                    >
                      <Maximize2 />
                    </Link>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Open full assistant</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DialogPrimitive.Close asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Close assistant">
                      <X />
                    </Button>
                  </DialogPrimitive.Close>
                </TooltipTrigger>
                <TooltipContent>Close (Esc)</TooltipContent>
              </Tooltip>
            </div>
            <ChatPanel
              compact
              sessionId={sessionId}
              tenderId={sessionId ? undefined : tenderId}
              onSessionCreated={(s: ChatSession) => {
                // An agent chat isn't tied to the tender page it started on: the agent moves between pages.
                remember({ sessionId: s.id, tenderId: agentMode.active ? null : tenderId })
                qc.setQueryData<ChatSession[]>(chatKeys.sessions, (prev) => (prev ? [s, ...prev.filter((x) => x.id !== s.id)] : prev))
              }}
              onNavigate={() => setOpen(false)}
              emptyTitle={tenderId ? "Ask about this tender" : "Ask me anything"}
              emptyHint={tenderId ? "Scope, eligibility, dates, documents: I'll read the tender for you." : undefined}
              footer={
                <p className="text-center text-[11px] text-muted-foreground">
                  Answers can be wrong. <button type="button" className="underline" onClick={() => { setOpen(false); navigate("/assistant") }}>See all chats</button>
                </p>
              }
            />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  )
}
