import { Award, BadgePercent, Crown, Gavel, Percent, RotateCcw, Swords, Trophy, Users } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { DataTable, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ChartCard } from "@/components/insights/ChartCard"
import { BandChart, RankedBarChart } from "@/components/insights/charts"
import { useMarket } from "@/components/insights/hooks"
import type { MarketMetrics } from "@/components/insights/types"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatDate, formatINR, formatNumber, formatPct } from "@/lib/format"
import { useDomains, useLabels, useStates } from "@/lib/queries"
import { cn } from "@/lib/utils"

type AwardRow = MarketMetrics["recent_awards"][number]

function discountTone(pct: number | null) {
  if (pct === null) return "text-muted-foreground"
  if (pct >= 15) return "text-success"
  if (pct < 0) return "text-destructive"
  return "text-foreground"
}

export default function MarketPage() {
  const [params, setParams] = useSearchParams()
  const domain = params.get("domain") ?? undefined
  const state = params.get("state") ?? undefined
  const states = useStates().data ?? []
  const domains = useDomains().data ?? []
  const { stateName, domainName } = useLabels()
  const query = useMarket(domain, state)
  const m = query.data

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }
  const topWinner = m?.top_winners[0]
  const maxWins = Math.max(1, ...(m?.top_winners ?? []).map((w) => w.wins))

  const columns: Column<AwardRow>[] = [
    {
      key: "title",
      header: "Tender",
      cell: (r) => (
        <div className="max-w-md min-w-0">
          <Link to={`/tenders/${r.tender_id}`} className="line-clamp-1 font-medium hover:text-primary">
            {r.title}
          </Link>
          <p className="font-mono text-[11px] text-muted-foreground">{r.reference_no}</p>
        </div>
      ),
    },
    { key: "vendor", header: "Winner", cell: (r) => <span className="line-clamp-1">{r.vendor_org_name || "—"}</span> },
    { key: "estimate", header: "Estimate", className: "text-right tabular", headerClassName: "text-right", cell: (r) => formatINR(r.estimated_value, { compact: true }) },
    { key: "amount", header: "Award", className: "text-right font-medium tabular", headerClassName: "text-right", cell: (r) => formatINR(r.amount, { compact: true }) },
    {
      key: "discount",
      header: "Discount",
      className: "text-right tabular",
      headerClassName: "text-right",
      cell: (r) => <span className={cn("font-semibold", discountTone(r.discount_pct))}>{formatPct(r.discount_pct)}</span>,
    },
    { key: "date", header: "Awarded", className: "text-muted-foreground", cell: (r) => formatDate(r.awarded_at) },
  ]

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero p-6 md:p-8">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <PageHeader
          className="relative pb-4"
          eyebrow="Competitive intelligence"
          title="Market intelligence"
          description="How awarded tenders priced against estimates, how many bidders compete, and who keeps winning."
        />
        <div className="relative flex flex-wrap items-center gap-2" role="toolbar" aria-label="Market filters">
          <Select value={domain ?? "all"} onValueChange={(v) => set("domain", v === "all" ? null : v)}>
            <SelectTrigger className="w-60 bg-card" aria-label="Domain">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All domains</SelectItem>
              {domains.map((d) => (
                <SelectItem key={d.key} value={d.key}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={state ?? "all"} onValueChange={(v) => set("state", v === "all" ? null : v)}>
            <SelectTrigger className="w-52 bg-card" aria-label="State">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All states and UTs</SelectItem>
              {states.map((s) => (
                <SelectItem key={s.code} value={s.code}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(domain || state) && (
            <Button variant="ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              <RotateCcw /> Reset
            </Button>
          )}
          {(domain || state) && (
            <p className="text-sm text-muted-foreground">
              Showing {[domain && domainName(domain), state && stateName(state)].filter(Boolean).join(" in ")}
            </p>
          )}
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Awarded tenders" value={formatNumber(m?.awarded_count)} icon={<Award />} loading={query.isLoading} />
        <StatCard
          label="Average discount"
          value={formatPct(m?.avg_discount_pct)}
          hint="Award price below the estimate"
          icon={<BadgePercent />}
          tone="success"
          loading={query.isLoading}
        />
        <StatCard label="Median bidders" value={m?.median_bids === null || m?.median_bids === undefined ? "—" : formatNumber(m.median_bids)} hint="Per awarded tender" icon={<Users />} tone="info" loading={query.isLoading} />
        <StatCard
          label="Top winner"
          value={<span className="line-clamp-1 text-lg">{topWinner?.org_name || "—"}</span>}
          hint={topWinner ? `${formatNumber(topWinner.wins)} wins · ${formatINR(topWinner.value, { compact: true })}` : undefined}
          icon={<Crown />}
          tone="saffron"
          loading={query.isLoading}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title="Discount distribution"
          icon={<Percent />}
          description="How far below the estimate tenders were awarded"
          loading={query.isLoading}
          error={query.error}
          onRetry={() => void query.refetch()}
        >
          {m && <BandChart data={m.discount_distribution} color="var(--chart-2)" label="Awards" />}
        </ChartCard>
        <ChartCard
          title="Competition by domain"
          icon={<Swords />}
          description="Average number of bids per closed tender"
          loading={query.isLoading}
          error={query.error}
        >
          {m &&
            (m.competition_by_domain.length ? (
              <RankedBarChart
                data={m.competition_by_domain.map((c) => ({ key: c.domain_key, label: c.domain_name, value: c.avg_bids }))}
                label="Avg bids"
                color="var(--chart-5)"
                format={(v) => v.toFixed(1)}
                limit={12}
                onSelect={(key) => set("domain", key)}
              />
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No closed tenders yet</p>
            ))}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <ChartCard title="Top winners" icon={<Trophy />} description="By number of awards" loading={query.isLoading} error={query.error}>
          {m?.top_winners.length ? (
            <ol className="space-y-3">
              {m.top_winners.map((w, i) => (
                <li key={w.org_name || i} className="space-y-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span
                      className={cn(
                        "grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold",
                        i === 0 ? "bg-saffron text-saffron-foreground" : i < 3 ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{w.org_name || "Unnamed vendor"}</span>
                    <span className="text-xs text-muted-foreground tabular">
                      {formatNumber(w.wins)} · {formatINR(w.value, { compact: true })}
                    </span>
                  </div>
                  <Progress value={(w.wins / maxWins) * 100} className="h-1" aria-label={`${w.org_name}: ${w.wins} wins`} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">No awards yet</p>
          )}
        </ChartCard>
        <div className="space-y-3">
          <h2 className="flex items-center gap-2 font-heading text-base font-semibold">
            <Gavel className="size-4 text-primary" /> Recent awards
          </h2>
          <DataTable
            columns={columns}
            rows={m?.recent_awards}
            rowKey={(r) => r.tender_id}
            loading={query.isLoading}
            empty={<span>No awards match these filters</span>}
          />
        </div>
      </div>
    </div>
  )
}
