import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react"

import { cn } from "@/lib/utils"

import type { Hint } from "./schema"

const ICONS = {
  ok: <CheckCircle2 className="size-4 shrink-0 text-success" />,
  warn: <AlertTriangle className="size-4 shrink-0 text-warning-foreground dark:text-warning" />,
  error: <XCircle className="size-4 shrink-0 text-destructive" />,
}

/** Live rule checks (GFR hints, EMD ratio, QCBS weights). */
export function HintList({ hints, className }: { hints: Hint[]; className?: string }) {
  if (!hints.length) return null
  return (
    <ul className={cn("space-y-2", className)} aria-live="polite">
      {hints.map((h, i) => (
        <li
          key={`${h.field ?? ""}${i}`}
          className={cn(
            "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
            h.level === "ok" && "border-success/25 bg-success/5",
            h.level === "warn" && "border-warning/30 bg-warning/10",
            h.level === "error" && "border-destructive/25 bg-destructive/5 text-destructive",
          )}
        >
          <span className="mt-0.5">{ICONS[h.level]}</span>
          <span>{h.text}</span>
        </li>
      ))}
    </ul>
  )
}
