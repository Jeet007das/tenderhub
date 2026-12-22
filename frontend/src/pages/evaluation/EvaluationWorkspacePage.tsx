// Evaluation workspace for one tender: open technical bids, evaluate each, open financials,
// rank (L1 / QCBS with the MSE L1 + 15% band) and award.
import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Award, BadgeCheck, CheckCircle2, ClipboardCheck, ExternalLink, FileLock2, LockOpen, PackageOpen, Trophy } from "lucide-react"
import { Link, useParams } from "react-router"
import { toast } from "sonner"

import { AwardDialog } from "@/components/bids/AwardDialog"
import { EvaluationDialog } from "@/components/bids/EvaluationDialog"
import { RankingTable } from "@/components/bids/RankingTable"
import { bidAmount, rankBids } from "@/components/bids/ranking"
import { estimateOf } from "@/components/bids/bidSchema"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { DataTable, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { EmptyState, ErrorState, LoadingGrid } from "@/components/common/States"
import { BidStatusBadge, TenderStatusBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime, formatINR } from "@/lib/format"
import type { BidForEvaluation, TenderDetail } from "@/lib/types"
import { cn } from "@/lib/utils"

const PHASES = [
  { key: "closed", label: "Bids closed", icon: FileLock2 },
  { key: "technical", label: "Technical evaluation", icon: ClipboardCheck },
  { key: "financial", label: "Financial opening", icon: PackageOpen },
  { key: "award", label: "Award", icon: Award },
] as const

export default function EvaluationWorkspacePage() {
  const { tenderId } = useParams()
  const qc = useQueryClient()
  const { can } = useAuth()
  const tenderKey = ["tender", tenderId] as const
  const bidsKey = ["tenders", tenderId, "bids"] as const
  const tender = useQuery({ queryKey: tenderKey, queryFn: () => http.get<TenderDetail>(`/tenders/${tenderId}`), enabled: Boolean(tenderId) })
  const bids = useQuery({
    queryKey: bidsKey,
    queryFn: () => http.get<BidForEvaluation[]>(`/tenders/${tenderId}/bids`),
    enabled: Boolean(tenderId) && Boolean(tender.data) && tender.data?.status !== "published" && tender.data?.status !== "draft",
  })
  const [evaluating, setEvaluating] = useState<BidForEvaluation | null>(null)
  const [awardFor, setAwardFor] = useState<string | null>(null)
  const [awardOpen, setAwardOpen] = useState(false)

  const t = tender.data
  const list = useMemo(() => (bids.data ?? []).filter((b) => b.status !== "draft"), [bids.data])
  const active = useMemo(() => list.filter((b) => b.status !== "withdrawn"), [list])
  const evaluated = active.filter((b) => b.evaluation?.qualified != null)
  const ranked = useMemo(
    () => (t && t.financial_opened ? rankBids(active, t.evaluation_method, { tech: t.tech_weight, fin: t.fin_weight }, t.mse_preference) : []),
    [active, t],
  )

  if (tender.isLoading) return <LoadingGrid rows={4} />
  if (tender.error) return <ErrorState error={tender.error} onRetry={() => void tender.refetch()} />
  if (!t) return null

  const phase = t.status === "awarded" ? 3 : t.financial_opened ? 3 : t.status === "under_evaluation" ? 1 : 0
  const canEvaluate = can("bid.evaluate")
  const canAward = can("bid.award")
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: tenderKey }), qc.invalidateQueries({ queryKey: bidsKey })])

  const run = async (path: string, ok: string) => {
    try {
      await http.post(path)
      toast.success(ok)
      await refresh()
      void qc.invalidateQueries({ queryKey: ["tenders", "evaluation-queue"] })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Something went wrong")
    }
  }

  const columns: Column<BidForEvaluation>[] = [
    {
      key: "vendor",
      header: "Bidder",
      cell: (b) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-medium">{b.vendor_org_name}</span>
            {b.vendor_msme && <Badge variant="outline">MSE</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">Submitted {formatDateTime(b.submitted_at)}</p>
        </div>
      ),
    },
    {
      key: "compliance",
      header: "Criteria claimed",
      cell: (b) => {
        const n = b.technical?.compliance?.filter((c) => c.complies).length ?? 0
        const total = t.eligibility.length
        return total ? (
          <div className="w-32 space-y-1">
            <p className="text-xs tabular">
              {n} / {total}
            </p>
            <Progress value={(n / total) * 100} className="h-1.5" />
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )
      },
    },
    {
      key: "capability",
      header: "Experience · Turnover",
      cell: (b) => (
        <span className="text-sm tabular">
          {b.technical?.experience_years ?? "—"} yrs · {b.technical?.turnover_cr != null ? `₹${b.technical.turnover_cr} Cr` : "—"}
        </span>
      ),
    },
    {
      key: "tech",
      header: "Tech score",
      className: "text-right tabular",
      headerClassName: "text-right",
      cell: (b) => b.evaluation?.tech_score ?? "—",
    },
    {
      key: "amount",
      header: "Bid value",
      className: "text-right tabular",
      headerClassName: "text-right",
      cell: (b) => (t.financial_opened ? formatINR(bidAmount(b)) : <span className="text-xs text-muted-foreground">Sealed</span>),
    },
    {
      key: "status",
      header: "Result",
      cell: (b) =>
        b.evaluation?.qualified === true ? (
          <Badge className="bg-success/15 text-success hover:bg-success/20">
            <BadgeCheck className="size-3" /> Qualified
          </Badge>
        ) : b.evaluation?.qualified === false ? (
          <Badge variant="destructive">Disqualified</Badge>
        ) : (
          <BidStatusBadge status={b.status} />
        ),
    },
    {
      key: "act",
      header: <span className="sr-only">Actions</span>,
      className: "text-right",
      cell: (b) =>
        t.status === "under_evaluation" && !t.financial_opened && canEvaluate && b.status !== "withdrawn" ? (
          <Button size="sm" variant={b.evaluation?.qualified == null ? "default" : "outline"} onClick={() => setEvaluating(b)}>
            {b.evaluation?.qualified == null ? "Evaluate" : "Revise"}
          </Button>
        ) : null,
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow={<span className="font-mono normal-case">{t.reference_no}</span>}
        title={t.title}
        description={`${t.evaluation_method.toUpperCase()} · ${t.covers} ${t.covers === 1 ? "cover" : "covers"} · estimate ${formatINR(t.estimated_value)}`}
        actions={
          <>
            <TenderStatusBadge status={t.status} />
            <Button asChild variant="outline" size="sm">
              <Link to={`/tenders/${t.id}`}>
                <ExternalLink /> Tender
              </Link>
            </Button>
          </>
        }
      />

      <ol className="mb-6 grid gap-2 sm:grid-cols-4" aria-label="Evaluation progress">
        {PHASES.map((p, i) => {
          const done = i < phase || t.status === "awarded"
          const current = i === phase && t.status !== "awarded"
          return (
            <li
              key={p.key}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-xl border bg-card p-3",
                current && "border-primary/40 bg-primary/5 ring-1 ring-primary/20",
                done && "border-success/30",
              )}
            >
              <span
                className={cn(
                  "grid size-8 place-items-center rounded-full",
                  done ? "bg-success text-success-foreground" : current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {done ? <CheckCircle2 className="size-4" /> : <p.icon className="size-4" />}
              </span>
              <span className="text-sm font-medium">{p.label}</span>
            </li>
          )
        })}
      </ol>

      {t.status === "published" && (
        <EmptyState
          icon={<FileLock2 />}
          title="Bidding is still open"
          description={`Bids stay sealed until ${formatDateTime(t.bid_submission_end)}.`}
        />
      )}

      {t.status === "closed" && (
        <Card className="mb-6 overflow-hidden">
          <CardContent className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="font-semibold">Bidding closed {formatDateTime(t.bid_submission_end)}</p>
              <p className="text-sm text-muted-foreground">
                {t.counts?.bids ?? list.length} bids received. Opening the technical covers starts the evaluation and is logged.
              </p>
            </div>
            {(canEvaluate || canAward) && (
              <ConfirmDialog
                title="Open technical bids?"
                description="Technical covers become visible to your evaluation committee. Financial covers stay sealed."
                confirmLabel="Open technical bids"
                onConfirm={() => run(`/tenders/${t.id}/open-technical`, "Technical bids opened")}
                trigger={
                  <Button size="lg">
                    <LockOpen /> Open technical bids
                  </Button>
                }
              />
            )}
          </CardContent>
        </Card>
      )}

      {t.award && (
        <Card className="mb-6 overflow-hidden ring-success/40">
          <div className="h-1 bg-success" />
          <CardContent className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-xl bg-success/15 text-success">
                <Trophy className="size-5" />
              </div>
              <div>
                <p className="font-semibold">Awarded to {t.award.vendor_org_name}</p>
                <p className="text-sm text-muted-foreground">
                  {formatINR(t.award.amount, { compact: false })} · {formatDateTime(t.award.awarded_at)}
                  {t.award.remarks && ` · ${t.award.remarks}`}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {t.status !== "published" && t.status !== "draft" && t.status !== "closed" && (
        <div className="space-y-6">
          {t.financial_opened && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Trophy className="size-5 text-saffron" /> Financial ranking
                </CardTitle>
                <CardDescription>
                  {t.evaluation_method === "qcbs"
                    ? `QCBS: financial score = lowest ÷ quote × 100; combined = ${t.tech_weight ?? 70}% technical + ${t.fin_weight ?? 30}% financial.`
                    : "Lowest evaluated price among qualified bids wins."}
                  {t.mse_preference && " MSE bids within L1 + 15% are flagged for purchase preference."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {ranked.length ? (
                  <RankingTable
                    ranked={ranked}
                    method={t.evaluation_method}
                    estimate={estimateOf(t)}
                    awardedBidId={t.award?.bid_id}
                    canAward={canAward && t.status !== "awarded"}
                    onAward={(id) => {
                      setAwardFor(id)
                      setAwardOpen(true)
                    }}
                  />
                ) : bids.isLoading ? (
                  <LoadingGrid rows={3} />
                ) : (
                  <EmptyState title="No qualified bids" description="Every bid was disqualified or withdrawn." />
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Technical evaluation</CardTitle>
              <CardDescription>
                {evaluated.length} of {active.length} bids evaluated
                {t.min_tech_score != null && ` · cut-off ${t.min_tech_score}`}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {bids.error ? (
                <ErrorState error={bids.error} onRetry={() => void bids.refetch()} />
              ) : (
                <DataTable
                  columns={columns}
                  rows={list}
                  rowKey={(b) => b.id}
                  loading={bids.isLoading}
                  empty={<EmptyState icon={<FileLock2 />} title="No bids were submitted" />}
                />
              )}
              {t.status === "under_evaluation" && !t.financial_opened && canAward && (
                <div className="flex flex-col gap-3 rounded-xl border border-dashed p-4 md:flex-row md:items-center md:justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Open financial bids</p>
                    <Progress value={active.length ? (evaluated.length / active.length) * 100 : 0} className="h-1.5 w-64" />
                    <p className="text-xs text-muted-foreground">
                      {evaluated.length < active.length
                        ? `Evaluate the remaining ${active.length - evaluated.length} bids first.`
                        : "All bids evaluated. Only qualified bidders' financial covers are opened."}
                    </p>
                  </div>
                  <ConfirmDialog
                    title="Open financial bids?"
                    description="Prices of technically qualified bids are revealed and ranked. This can't be undone."
                    confirmLabel="Open financial bids"
                    onConfirm={() => run(`/tenders/${t.id}/open-financial`, "Financial bids opened and ranked")}
                    trigger={
                      <Button disabled={!active.length || evaluated.length < active.length}>
                        <PackageOpen /> Open financial bids
                      </Button>
                    }
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <EvaluationDialog
        bid={evaluating}
        tender={t}
        open={Boolean(evaluating)}
        onOpenChange={(o) => !o && setEvaluating(null)}
        onSaved={(b) => {
          qc.setQueryData<BidForEvaluation[]>(bidsKey, (prev) => prev?.map((x) => (x.id === b.id ? { ...x, ...b } : x)))
          void qc.invalidateQueries({ queryKey: bidsKey })
        }}
      />
      <AwardDialog
        tender={t}
        ranked={ranked}
        initialBidId={awardFor}
        open={awardOpen}
        onOpenChange={setAwardOpen}
        onAwarded={(next) => {
          qc.setQueryData(tenderKey, next)
          void refresh()
        }}
      />
    </>
  )
}
