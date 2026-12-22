import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/** Definition-list of label/value facts, two columns on wide screens. */
export function Facts({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 sm:grid-cols-2", className)}>
      {items.map(([label, value], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 text-sm font-medium break-words">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  )
}

export function YesNo({ value, yes = "Yes", no = "No" }: { value: boolean | null | undefined; yes?: string; no?: string }) {
  if (value === null || value === undefined) return <>—</>
  return (
    <span className={cn("inline-flex items-center gap-1.5", value ? "text-success" : "text-muted-foreground")}>
      <span className={cn("size-1.5 rounded-full", value ? "bg-success" : "bg-muted-foreground/50")} />
      {value ? yes : no}
    </span>
  )
}
