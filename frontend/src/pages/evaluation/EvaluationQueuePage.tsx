// Tenders whose bidding has closed and that are waiting for (or in) evaluation.
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, CalendarClock, ClipboardCheck, FileStack, Gavel, Inbox, MapPin } from "lucide-react"
import { Link } from "react-router"

import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { TenderStatusBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { http } from "@/lib/api"
import { formatDateTime, formatINR, fromNow } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import type { Page, TenderCard } from "@/lib/types"

type QueueItem = TenderCard & { bid_count: number; evaluated_count?: number; bid_opening_at?: string | null }

export default function EvaluationQueuePage() {
  const { stateName } = useLabels()
  const q = useQuery({
    queryKey: ["tenders", "evaluation-queue"],
    queryFn: async () => {
      const res = await http.get<QueueItem[] | Page<QueueItem>>("/tenders/evaluation-queue")
      return Array.isArray(res) ? res : (res?.items ?? [])
    },
  })
  const items = q.data ?? []
  const closed = items.filter((t) => t.status === "closed")
  const evaluating = items.filter((t) => t.status === "under_evaluation")
  const bids = items.reduce((n, t) => n + (t.bid_count ?? 0), 0)

  return (
    <>
      <PageHeader
        eyebrow="Evaluation"
        title="Evaluation queue"
        description="Tenders past their deadline. Open the technical bids, evaluate, open financials, then award."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Awaiting technical opening" value={closed.length} icon={<Inbox className="size-5" />} tone="saffron" loading={q.isLoading} />
        <StatCard label="Under evaluation" value={evaluating.length} icon={<ClipboardCheck className="size-5" />} tone="info" loading={q.isLoading} />
        <StatCard label="Bids to assess" value={bids} icon={<FileStack className="size-5" />} loading={q.isLoading} />
      </div>

      <div className="mt-6">
        {q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : q.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-56 rounded-xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Gavel />}
            title="Nothing to evaluate"
            description="Tenders appear here once their bid submission deadline passes."
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {items.map((t) => (
              <Card key={t.id} className="card-hover flex flex-col">
                <CardHeader className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs text-muted-foreground">{t.reference_no}</span>
                    <TenderStatusBadge status={t.status} />
                  </div>
                  <Link to={`/evaluation/${t.id}`} className="line-clamp-2 font-semibold leading-snug hover:text-primary">
                    {t.title}
                  </Link>
                </CardHeader>
                <CardContent className="flex-1 space-y-3 text-sm">
                  <div className="space-y-1 text-muted-foreground">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="size-3.5" /> {t.state_name || stateName(t.state_code)}
                      {t.domain_name && ` · ${t.domain_name}`}
                    </p>
                    <p className="flex items-center gap-1.5">
                      <CalendarClock className="size-3.5" /> Closed {formatDateTime(t.bid_submission_end)} ({fromNow(t.bid_submission_end)})
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="tabular">
                      {t.bid_count} {t.bid_count === 1 ? "bid" : "bids"}
                    </Badge>
                    {t.evaluated_count != null && (
                      <Badge variant="outline" className="tabular">
                        {t.evaluated_count} evaluated
                      </Badge>
                    )}
                    <span className="ml-auto font-semibold tabular">{formatINR(t.estimated_value)}</span>
                  </div>
                </CardContent>
                <CardFooter>
                  <Button asChild className="w-full" variant={t.status === "closed" ? "default" : "outline"}>
                    <Link to={`/evaluation/${t.id}`}>
                      {t.status === "closed" ? "Start evaluation" : "Continue evaluation"} <ArrowRight />
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
