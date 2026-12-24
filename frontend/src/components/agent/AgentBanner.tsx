// A strip at the top of the page while the UI agent works in this tab, so it is always clear who is moving the
// page, with a Stop that works from anywhere (also when the chat window is closed).
import { Bot, CircleHelp, Square } from "lucide-react"

import { useActiveRun } from "@/agent/store"
import { Button } from "@/components/ui/button"

export function AgentBanner() {
  const run = useActiveRun()
  if (!run) return null
  const waiting = run.phase === "waiting"
  return (
    <div
      role="status"
      aria-live="polite"
      data-agent-ui
      className="sticky top-16 z-20 flex items-center gap-2 border-b border-primary/20 bg-primary/10 px-4 py-1.5 text-xs text-primary backdrop-blur-md"
    >
      {waiting ? <CircleHelp className="size-3.5" /> : <Bot className="size-3.5 animate-pulse" />}
      <span className="font-medium">{waiting ? "Agent is waiting for you in the chat" : "Agent is working"}</span>
      <Button type="button" size="xs" variant="outline" className="ml-auto border-primary/30 bg-background/70" onClick={run.stop}>
        <Square className="fill-current" /> Stop
      </Button>
    </div>
  )
}
