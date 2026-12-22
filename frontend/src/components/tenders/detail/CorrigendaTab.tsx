import { ArrowRight, FilePenLine } from "lucide-react"

import { EmptyState } from "@/components/common/States"
import { Card, CardContent } from "@/components/ui/card"
import { formatDateTime, fromNow } from "@/lib/format"
import type { Corrigendum } from "@/lib/types"

import { formatChangeValue } from "./utils"

export function CorrigendaTab({ corrigenda }: { corrigenda: Corrigendum[] }) {
  if (!corrigenda.length) {
    return <EmptyState icon={<FilePenLine />} title="No corrigenda" description="The tender hasn't been amended since it was published." />
  }
  const sorted = [...corrigenda].sort((a, b) => b.number - a.number)
  return (
    <ol className="relative space-y-5 border-l-2 border-primary/20 pl-6" aria-label="Corrigenda">
      {sorted.map((c) => (
        <li key={c.id} className="relative">
          <span aria-hidden className="absolute top-3 -left-[35px] grid size-6 place-items-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground ring-4 ring-background">
            {c.number}
          </span>
          <Card size="sm">
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">Corrigendum {c.number}</p>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(c.issued_at)} · {fromNow(c.issued_at)}
                  {c.issued_by_name && ` · ${c.issued_by_name}`}
                </p>
              </div>
              <p className="text-sm text-muted-foreground">{c.summary}</p>
              {c.changes.length > 0 && (
                <ul className="divide-y rounded-lg border">
                  {c.changes.map((ch) => (
                    <li key={ch.field} className="grid gap-1 px-3 py-2 text-sm sm:grid-cols-[180px_1fr]">
                      <span className="font-medium">{ch.label}</span>
                      <span className="flex flex-wrap items-center gap-2">
                        <del className="rounded bg-destructive/10 px-1.5 text-destructive decoration-destructive/50">{formatChangeValue(ch.old)}</del>
                        <ArrowRight className="size-3.5 text-muted-foreground" aria-label="changed to" />
                        <ins className="rounded bg-success/10 px-1.5 text-success no-underline">{formatChangeValue(ch.new)}</ins>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </li>
      ))}
    </ol>
  )
}
