// Floating "Ask AI" launcher (bottom-right) that opens a compact assistant in a drawer.
// Hidden without ai.chat or the ai_chat feature, and on the full assistant page.
// On a tender page, new chats carry that tender as context. ⌘J / Ctrl+J toggles it.
import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Maximize2, Sparkles, SquarePen, X } from "lucide-react"
import { Link, useLocation, useNavigate } from "react-router"

import { ChatPanel } from "@/components/chat/ChatPanel"
import { chatKeys } from "@/components/chat/useChat"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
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
  const enabled = can("ai.chat") && feature("ai_chat")
  const onAssistantPage = location.pathname.startsWith("/assistant")
  const tenderId = TENDER_PATH.exec(location.pathname)?.[1] ?? null
  const raised = RAISED.some((r) => r.test(location.pathname))

  // A chat started on another tender's page doesn't follow you to this one.
  const sessionId = stored && (stored.tenderId === null || stored.tenderId === tenderId) ? stored.sessionId : null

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

  const remember = (value: { sessionId: string; tenderId: string | null } | null) => {
    setStored(value)
    try {
      if (value) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value))
      else sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      /* storage unavailable: keep it in memory */
    }
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => setOpen(true)}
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

      {/* Opens beside the current page: no blurred backdrop, and the page stays usable while chatting. */}
      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-md"
          showCloseButton={false}
          showOverlay={false}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <SheetHeader className="flex-row items-center gap-3 border-b bg-hero px-4 py-3">
            <div className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-primary to-saffron text-primary-foreground shadow-md">
              <Sparkles className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <SheetTitle className="text-sm">TenderHub assistant</SheetTitle>
              <SheetDescription className="truncate text-xs">
                {tenderId ? "Answers about the tender you're viewing" : "Search tenders, rules and your bids"}
              </SheetDescription>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={() => remember(null)} disabled={!sessionId}>
                  <SquarePen />
                </Button>
              </TooltipTrigger>
              <TooltipContent>New chat</TooltipContent>
            </Tooltip>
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
                <SheetClose asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Close assistant">
                    <X />
                  </Button>
                </SheetClose>
              </TooltipTrigger>
              <TooltipContent>Close (Esc)</TooltipContent>
            </Tooltip>
          </SheetHeader>
          <ChatPanel
            compact
            sessionId={sessionId}
            tenderId={sessionId ? undefined : tenderId}
            onSessionCreated={(s: ChatSession) => {
              remember({ sessionId: s.id, tenderId })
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
        </SheetContent>
      </Sheet>
    </>
  )
}
