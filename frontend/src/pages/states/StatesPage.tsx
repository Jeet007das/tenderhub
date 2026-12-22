import { IndianRupee, Layers, Map as MapIcon, MapPinned, Trophy } from "lucide-react"
import { useMemo } from "react"
import { Link, useSearchParams } from "react-router"

import { DataTable, type Column, type SortState } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ChartCard } from "@/components/insights/ChartCard"
import { FacetBars } from "@/components/insights/FacetBars"
import { IndiaTileMap } from "@/components/insights/IndiaTileMap"
import { useByState } from "@/components/insights/hooks"
import type { StateMetric } from "@/components/insights/types"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatINR, formatNumber } from "@/lib/format"
import { useStates } from "@/lib/queries"

type Metric = "count" | "active" | "value"
const METRICS: Record<Metric, { label: string; format: (v: number) => string }> = {
  active: { label: "Open tenders", format: formatNumber },
  count: { label: "All tenders", format: formatNumber },
  value: { label: "Total value", format: (v) => formatINR(v, { compact: true }) },
}
const SORT_KEYS = ["state_name", "region", "count", "active", "value"] as const

export default function StatesPage() {
  const [params, setParams] = useSearchParams()
  const metric: Metric = (["count", "active", "value"] as const).includes(params.get("metric") as Metric) ? (params.get("metric") as Metric) : "active"
  const region = params.get("region")
  const sortKey = (SORT_KEYS as readonly string[]).includes(params.get("sort") ?? "") ? (params.get("sort") as string) : metric
  const sortDir = params.get("dir") === "asc" ? "asc" : "desc"
  const states = useStates()
  const query = useByState()

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  const regions = useMemo(() => [...new Set((states.data ?? []).map((s) => s.region))].sort(), [states.data])
  const kindByCode = useMemo(() => new Map((states.data ?? []).map((s) => [s.code, s])), [states.data])
  const rows = useMemo(() => (query.data ?? []).filter((r) => !region || r.region === region), [query.data, region])
  const values = useMemo(() => Object.fromEntries((query.data ?? []).map((r) => [r.state_code, r[metric]])), [query.data, metric])
  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1
    return [...rows].sort((a, b) => {
      const av = a[sortKey as keyof StateMetric]
      const bv = b[sortKey as keyof StateMetric]
      return (typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv))) * dir
    })
  }, [rows, sortKey, sortDir])
  const totals = useMemo(
    () => rows.reduce((acc, r) => ({ count: acc.count + r.count, active: acc.active + r.active, value: acc.value + r.value }), { count: 0, active: 0, value: 0 }),
    [rows],
  )
  const leader = sorted.length ? [...rows].sort((a, b) => b[metric] - a[metric])[0] : undefined
  const regionBars = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of query.data ?? []) map.set(r.region, (map.get(r.region) ?? 0) + r[metric])
    return [...map.entries()].map(([k, v]) => ({ key: k, label: k, count: v }))
  }, [query.data, metric])

  const columns: Column<StateMetric>[] = [
    {
      key: "state_name",
      header: "State / UT",
      sortable: true,
      cell: (r) => (
        <div className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-md bg-primary/10 font-mono text-[11px] font-bold text-primary">{r.state_code}</span>
          <div>
            <p className="font-medium">{r.state_name}</p>
            <p className="text-xs text-muted-foreground">{kindByCode.get(r.state_code)?.capital}</p>
          </div>
        </div>
      ),
    },
    {
      key: "region",
      header: "Region",
      sortable: true,
      cell: (r) => (
        <span className="flex items-center gap-1.5">
          {r.region}
          {kindByCode.get(r.state_code)?.kind === "ut" && <Badge variant="outline" className="text-[10px]">UT</Badge>}
        </span>
      ),
    },
    { key: "active", header: "Open", sortable: true, className: "text-right tabular", headerClassName: "text-right", cell: (r) => formatNumber(r.active) },
    { key: "count", header: "All tenders", sortable: true, className: "text-right tabular", headerClassName: "text-right", cell: (r) => formatNumber(r.count) },
    { key: "value", header: "Value", sortable: true, className: "text-right tabular", headerClassName: "text-right", cell: (r) => formatINR(r.value, { compact: true }) },
    {
      key: "share",
      header: `Share of ${METRICS[metric].label.toLowerCase()}`,
      className: "w-40",
      cell: (r) => {
        const pct = totals[metric] ? (r[metric] / totals[metric]) * 100 : 0
        return (
          <div className="flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, pct * 3)}%` }} />
            </div>
            <span className="w-10 text-right text-xs text-muted-foreground tabular">{pct.toFixed(1)}%</span>
          </div>
        )
      },
    },
  ]

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero p-6 md:p-8">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <PageHeader
          className="relative pb-0"
          eyebrow="Statewise"
          title="Tenders across India"
          description="All 36 states and union territories. Pick a metric, focus on a region, and tap a state to drill in."
          actions={
            <>
              <ToggleGroup type="single" variant="outline" value={metric} onValueChange={(v) => v && set({ metric: v === "active" ? null : v, sort: null, dir: null })} aria-label="Map metric">
                <ToggleGroupItem value="active">Open</ToggleGroupItem>
                <ToggleGroupItem value="count">All</ToggleGroupItem>
                <ToggleGroupItem value="value">Value</ToggleGroupItem>
              </ToggleGroup>
              <Select value={region ?? "all"} onValueChange={(v) => set({ region: v === "all" ? null : v })}>
                <SelectTrigger className="w-40 bg-card" aria-label="Region">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All regions</SelectItem>
                  {regions.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          }
        />
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={region ? `States in ${region}` : "States and UTs"} value={formatNumber(rows.length)} icon={<MapPinned />} loading={query.isLoading} />
        <StatCard label="Open tenders" value={formatNumber(totals.active)} icon={<Layers />} tone="info" loading={query.isLoading} />
        <StatCard label="Total value" value={formatINR(totals.value, { compact: true })} icon={<IndianRupee />} tone="success" loading={query.isLoading} />
        <StatCard
          label={`Leader by ${METRICS[metric].label.toLowerCase()}`}
          value={leader ? <Link to={`/states/${leader.state_code}`} className="hover:text-primary">{leader.state_name}</Link> : "—"}
          hint={leader ? METRICS[metric].format(leader[metric]) : undefined}
          icon={<Trophy />}
          tone="saffron"
          loading={query.isLoading}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <ChartCard
          title={`${METRICS[metric].label} by state`}
          icon={<MapIcon />}
          description="Darker tiles mean more. Hover for details; click to open the state."
          error={query.error}
          onRetry={() => void query.refetch()}
        >
          <IndiaTileMap
            values={values}
            metricLabel={METRICS[metric].label}
            format={METRICS[metric].format}
            region={region}
            loading={query.isLoading}
            details={(code) => {
              const r = query.data?.find((x) => x.state_code === code)
              return r ? (
                <span className="block text-[11px] opacity-80">
                  {formatNumber(r.active)} open · {formatNumber(r.count)} total · {formatINR(r.value, { compact: true })}
                </span>
              ) : null
            }}
          />
        </ChartCard>
        <ChartCard title="By region" icon={<Layers />} description={METRICS[metric].label} loading={query.isLoading}>
          <FacetBars items={regionBars} color="var(--chart-2)" format={METRICS[metric].format} />
          <p className="mt-4 text-xs text-muted-foreground">
            {metric === "value" ? "Values" : "Counts"} are shown as a share of all of India. Pick a region above to focus the map and table.
          </p>
        </ChartCard>
      </div>

      <DataTable
        columns={columns}
        rows={sorted}
        rowKey={(r) => r.state_code}
        loading={query.isLoading}
        rowHref={(r) => `/states/${r.state_code}`}
        sort={{ key: sortKey, dir: sortDir } as SortState}
        onSortChange={(s) => set({ sort: s.key, dir: s.dir })}
        empty={<span>No states in this region</span>}
      />
    </div>
  )
}
