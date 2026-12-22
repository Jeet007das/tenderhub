import { Link } from "react-router"

import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

export interface BarItem {
  key: string
  label: string
  count: number
  href?: string
}

/** Lightweight horizontal bars (CSS only) for facet-style breakdowns. */
export function FacetBars({
  items,
  limit = 10,
  className,
  color = "var(--chart-1)",
  emptyText = "No data",
  format = formatNumber,
}: {
  items: BarItem[]
  limit?: number
  className?: string
  color?: string
  emptyText?: string
  format?: (value: number) => string
}) {
  const rows = [...items].filter((i) => i.count > 0).sort((a, b) => b.count - a.count).slice(0, limit)
  const max = Math.max(1, ...rows.map((r) => r.count))
  const total = items.reduce((s, i) => s + i.count, 0)
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
  return (
    <ul className={cn("space-y-2.5", className)}>
      {rows.map((r) => {
        const label = (
          <span className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate">{r.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular">
              {format(r.count)}
              {total > 0 && <span className="ml-1 opacity-70">· {Math.round((r.count / total) * 100)}%</span>}
            </span>
          </span>
        )
        return (
          <li key={r.key} className="space-y-1">
            {r.href ? (
              <Link to={r.href} className="block hover:text-primary">
                {label}
              </Link>
            ) : (
              label
            )}
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div
                className="h-full rounded-full transition-[width] duration-500"
                style={{ width: `${(r.count / max) * 100}%`, background: `linear-gradient(90deg, color-mix(in oklch, ${color} 55%, transparent), ${color})` }}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
