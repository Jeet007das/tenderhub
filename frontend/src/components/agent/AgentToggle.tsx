// "Agent on / Paused" in the chat header. Shown only to users who may use the UI agent. Paused: messages go to the
// plain assistant and the page never moves. While the bot check runs it says "Verifying…".
import { Bot, Loader2, Pause } from "lucide-react"

import { setAgentPaused } from "@/agent/store"
import type { AgentMode } from "@/agent/useAgentMode"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export function AgentToggle({ mode, className }: { mode: AgentMode; className?: string }) {
  if (!mode.available) return null
  const on = mode.active
  const label = on ? (mode.verifying ? "Verifying…" : "Agent on") : "Paused"
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={on ? "UI agent on. Pause it" : "UI agent paused. Turn it on"}
          onClick={() => setAgentPaused(on)}
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors",
            on ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15" : "text-muted-foreground hover:bg-muted",
            className,
          )}
        >
          {on && mode.verifying ? <Loader2 className="size-3 animate-spin" /> : on ? <Bot className="size-3" /> : <Pause className="size-3" />}
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        {on ? "The assistant can move around the app and fill forms for you. Click to pause." : "The assistant only answers. Click to let it work in the app."}
      </TooltipContent>
    </Tooltip>
  )
}
