import { Clock } from "lucide-react"

import { deadlineLabel, formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"

const TONES = {
  danger: "bg-destructive/10 text-destructive ring-destructive/20",
  warning: "bg-warning/15 text-warning-foreground ring-warning/30 dark:text-warning",
  ok: "bg-success/10 text-success ring-success/20",
  muted: "bg-muted text-muted-foreground ring-border",
} as const

export function DeadlineChip({ deadline, className }: { deadline: string | null | undefined; className?: string }) {
  const { text, tone } = deadlineLabel(deadline)
  return (
    <span
      title={deadline ? `Bid submission ends ${formatDateTime(deadline)}` : undefined}
      className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 tabular", TONES[tone], className)}
    >
      <Clock className="size-3" />
      {text}
    </span>
  )
}
