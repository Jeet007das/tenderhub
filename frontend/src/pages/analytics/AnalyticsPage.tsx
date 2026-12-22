import { BarChart3, Building2, Coins, IndianRupee, Layers, Map as MapIcon, PieChart, RotateCcw, TrendingUp } from "lucide-react"
import { useMemo } from "react"
import { useNavigate, useSearchParams } from "react-router"

import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ChartCard } from "@/components/insights/ChartCard"
import { IndiaTileMap } from "@/components/insights/IndiaTileMap"
import { MultiSelectFilter } from "@/components/insights/MultiSelectFilter"
import { BandChart, DomainBarChart, RankedBarChart, StatusDonut, TimelineChart, TopBuyersChart } from "@/components/insights/charts"
import {
  useByDomain,
  useByState,
  useStatusCounts,
  useTimeline,
  useTopBuyers,
  useValueDistribution,
  type MetricFilters,
} from "@/components/insights/hooks"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useAuth } from "@/lib/auth"
import { formatINR, formatNumber } from "@/lib/format"
import { useDomains, useStates } from "@/lib/queries"

type Metric = "count" | "active" | "value"
const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : [])
const fmt = (m: Metric) => (m === "value" ? (v: number) => formatINR(v, { compact: true }) : formatNumber)
const METRIC_LABEL: Record<Metric, string> = { count: "All tenders", active: "Open tenders", value: "Value" }

export default function AnalyticsPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const states = list(params.get("states"))
  const domains = list(params.get("domains"))
  const months = [6, 12, 24].includes(Number(params.get("months"))) ? Number(params.get("months")) : 12
  const metric: Metric = (["count", "active", "value"] as const).includes(params.get("metric") as Metric) ? (params.get("metric") as Metric) : "count"
  const scope = params.get("scope") === "mine" ? "mine" : "all"
  const hasOrg = user?.organization?.type === "buyer" || user?.organization?.type === "vendor"

  const stateMeta = useStates().data ?? []
  const domainMeta = useDomains().data ?? []
  const filters: MetricFilters = { states, domains, scope }
  const byState = useByState({ domains, scope })
  const byDomain = useByDomain({ states, scope })
  const timeline = useTimeline(months, filters)
  const status = useStatusCounts(filters)
  const buyers = useTopBuyers(10, filters)
  const bands = useValueDistribution(filters)

  const set = (patch: Record<string, string | string[] | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      const s = Array.isArray(v) ? v.join(",") : v
      if (s) next.set(k, s)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  // KPIs follow the state filter (by-state is filtered by domain server-side).
  const stateRows = useMemo(() => (byState.data ?? []).filter((r) => !states.length || states.includes(r.state_code)), [byState.data, states])
  const kpi = useMemo(
    () => stateRows.reduce((a, r) => ({ count: a.count + r.count, active: a.active + r.active, value: a.value + r.value }), { count: 0, active: 0, value: 0 }),
    [stateRows],
  )
  const awarded = (status.data ?? []).find((s) => s.status === "awarded")?.count ?? 0
  const decided = (status.data ?? []).filter((s) => ["awarded", "cancelled"].includes(s.status)).reduce((a, s) => a + s.count, 0)
  const values = useMemo(() => Object.fromEntries((byState.data ?? []).map((r) => [r.state_code, r[metric]])), [byState.data, metric])
  const filtered = states.length + domains.length > 0

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero p-6 md:p-8">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <PageHeader
          className="relative pb-4"
          eyebrow="Insights"
          title="Analytics"
          description="Where public money is going: by state, domain, month, status, buyer and contract size."
        />
        <div className="relative flex flex-wrap items-center gap-2" role="toolbar" aria-label="Analytics filters">
          <MultiSelectFilter
            label="States"
            options={stateMeta.map((s) => ({ value: s.code, label: s.name }))}
            value={states}
            onChange={(v) => set({ states: v })}
            className="w-52"
          />
          <MultiSelectFilter
            label="Domains"
            options={domainMeta.map((d) => ({ value: d.key, label: d.name }))}
            value={domains}
            onChange={(v) => set({ domains: v })}
            className="w-52"
          />
          <Select value={String(months)} onValueChange={(v) => set({ months: v === "12" ? null : v })}>
            <SelectTrigger className="w-36 bg-card" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="6">Last 6 months</SelectItem>
              <SelectItem value="12">Last 12 months</SelectItem>
              <SelectItem value="24">Last 24 months</SelectItem>
            </SelectContent>
          </Select>
          {hasOrg && (
            <ToggleGroup type="single" variant="outline" value={scope} onValueChange={(v) => v && set({ scope: v === "all" ? null : v })} aria-label="Scope" className="bg-card">
              <ToggleGroupItem value="all">All of India</ToggleGroupItem>
              <ToggleGroupItem value="mine">My organisation</ToggleGroupItem>
            </ToggleGroup>
          )}
          {filtered && (
            <Button variant="ghost" onClick={() => set({ states: null, domains: null })}>
              <RotateCcw /> Reset
            </Button>
          )}
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Tenders" value={formatNumber(kpi.count)} icon={<Layers />} loading={byState.isLoading} hint={filtered ? "Matching your filters" : "All time, excluding drafts"} />
        <StatCard label="Open now" value={formatNumber(kpi.active)} icon={<TrendingUp />} tone="info" loading={byState.isLoading} />
        <StatCard label="Total value" value={formatINR(kpi.value, { compact: true })} icon={<IndianRupee />} tone="success" loading={byState.isLoading} />
        <StatCard
          label="Award rate"
          value={decided ? `${Math.round((awarded / decided) * 100)}%` : "—"}
          hint={`${formatNumber(awarded)} awarded of ${formatNumber(decided)} decided`}
          icon={<Coins />}
          tone="saffron"
          loading={status.isLoading}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard
          className="xl:col-span-3"
          title="By state"
          icon={<MapIcon />}
          description="Click a state to add it to the filter"
          error={byState.error}
          onRetry={() => void byState.refetch()}
          action={
            <ToggleGroup type="single" variant="outline" size="sm" value={metric} onValueChange={(v) => v && set({ metric: v === "count" ? null : v })} aria-label="State metric">
              <ToggleGroupItem value="count">All</ToggleGroupItem>
              <ToggleGroupItem value="active">Open</ToggleGroupItem>
              <ToggleGroupItem value="value">Value</ToggleGroupItem>
            </ToggleGroup>
          }
        >
          <IndiaTileMap
            values={values}
            metricLabel={METRIC_LABEL[metric]}
            format={fmt(metric)}
            loading={byState.isLoading}
            selected={states.length === 1 ? states[0] : null}
            onSelect={(code) => set({ states: states.includes(code) ? states.filter((s) => s !== code) : [...states, code] })}
          />
        </ChartCard>
        <ChartCard className="xl:col-span-2" title="Top 10 states" icon={<BarChart3 />} description={METRIC_LABEL[metric]} loading={byState.isLoading} error={byState.error}>
          <RankedBarChart
            data={(byState.data ?? []).map((r) => ({ key: r.state_code, label: r.state_name, value: r[metric] }))}
            label={METRIC_LABEL[metric]}
            format={fmt(metric)}
            onSelect={(code) => navigate(`/states/${code}`)}
            labelWidth={130}
          />
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard
          className="xl:col-span-3"
          title="Over time"
          icon={<TrendingUp />}
          description={`Published and awarded, last ${months} months`}
          loading={timeline.isLoading}
          error={timeline.error}
          onRetry={() => void timeline.refetch()}
        >
          {timeline.data && <TimelineChart data={timeline.data} />}
        </ChartCard>
        <ChartCard className="xl:col-span-2" title="Status mix" icon={<PieChart />} loading={status.isLoading} error={status.error} onRetry={() => void status.refetch()}>
          {status.data && <StatusDonut data={status.data} />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title="By domain"
          icon={<Layers />}
          description="Click a domain to filter"
          loading={byDomain.isLoading}
          error={byDomain.error}
          onRetry={() => void byDomain.refetch()}
        >
          {byDomain.data && (
            <DomainBarChart
              data={byDomain.data}
              metric={metric}
              limit={12}
              onSelect={(key) => set({ domains: domains.includes(key) ? domains : [...domains, key] })}
            />
          )}
        </ChartCard>
        <ChartCard title="Contract size" icon={<Coins />} description="How many tenders fall in each contract size" loading={bands.isLoading} error={bands.error} onRetry={() => void bands.refetch()}>
          {bands.data && <BandChart data={bands.data} label="Tenders" />}
        </ChartCard>
      </div>

      <ChartCard title="Top buyers by value" icon={<Building2 />} loading={buyers.isLoading} error={buyers.error} onRetry={() => void buyers.refetch()}>
        {buyers.data?.length ? <TopBuyersChart data={buyers.data} /> : <p className="py-8 text-center text-sm text-muted-foreground">No buyers match these filters</p>}
      </ChartCard>
    </div>
  )
}
