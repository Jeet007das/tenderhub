import { useEffect, useState } from "react"

import { cn } from "@/lib/utils"

function parts(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 }
}

/** Live countdown (days / hours / minutes / seconds) to a deadline. */
export function Countdown({ to, label = "Bids close in", className }: { to: string | null | undefined; label?: string; className?: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  if (!to) return null
  const ms = new Date(to).getTime() - now
  if (ms <= 0) {
    return (
      <div className={cn("rounded-xl border bg-muted/50 px-4 py-3 text-sm font-medium text-muted-foreground", className)}>
        Bid submission has closed
      </div>
    )
  }
  const { d, h, m, s } = parts(ms)
  const urgent = ms < 3 * 86400_000
  const cells: [number, string][] = [
    [d, "days"],
    [h, "hrs"],
    [m, "min"],
    [s, "sec"],
  ]
  return (
    <div className={cn("space-y-1.5", className)}>
      <p className={cn("text-xs font-semibold tracking-wider uppercase", urgent ? "text-destructive" : "text-muted-foreground")}>
        {label}
      </p>
      <div
        role="timer"
        aria-label={`${d} days ${h} hours ${m} minutes left`}
        className="flex gap-1.5"
      >
        {cells.map(([v, unit]) => (
          <div
            key={unit}
            className={cn(
              "flex min-w-13 flex-col items-center rounded-lg border bg-card/80 px-2 py-1.5 shadow-xs backdrop-blur",
              urgent && "border-destructive/30 bg-destructive/5",
            )}
          >
            <span aria-hidden className={cn("font-heading text-xl leading-none font-bold tabular", urgent && "text-destructive")}>
              {String(v).padStart(2, "0")}
            </span>
            <span aria-hidden className="mt-0.5 text-[10px] text-muted-foreground uppercase">
              {unit}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
