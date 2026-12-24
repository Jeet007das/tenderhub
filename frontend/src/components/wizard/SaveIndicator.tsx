import { AlertCircle, CheckCircle2, CloudUpload, Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import type { SaveStatus } from "./useAutosave"

const time = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" })

/** "Saving…", "Saved · 10:42" or "Couldn't save · Retry", announced politely to screen readers. */
export function SaveIndicator({
  status,
  savedAt,
  onRetry,
  idleText = "Draft not saved yet",
  className,
}: {
  status: SaveStatus
  savedAt: Date | null
  onRetry?: () => void
  idleText?: string
  className?: string
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-agent-save={status}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium text-muted-foreground",
        status === "error" && "border-destructive/30 text-destructive",
        className,
      )}
    >
      {status === "saving" && (
        <>
          <Loader2 className="size-3.5 animate-spin text-primary" /> Saving…
        </>
      )}
      {status === "saved" && savedAt && (
        <>
          <CheckCircle2 className="size-3.5 text-success" /> Saved · {time.format(savedAt)}
        </>
      )}
      {status === "idle" && (
        <>
          <CloudUpload className="size-3.5" /> {savedAt ? `Saved · ${time.format(savedAt)}` : idleText}
        </>
      )}
      {status === "error" && (
        <>
          <AlertCircle className="size-3.5" /> Couldn't save
          {onRetry && (
            <Button type="button" variant="link" size="xs" className="h-auto px-1 text-destructive" onClick={onRetry}>
              Retry
            </Button>
          )}
        </>
      )}
    </div>
  )
}
