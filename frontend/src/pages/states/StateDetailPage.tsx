import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { ArrowLeft, ArrowRight, Building2, Crown, IndianRupee, Landmark, Layers, MapPin, PieChart, Search, TrendingUp, X } from "lucide-react"
import { useMemo } from "react"
import { Link, useParams, useSearchParams } from "react-router"

import { PageControls } from "@/components/common/DataTable"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { ChartCard } from "@/components/insights/ChartCard"
import { FacetBars } from "@/components/insights/FacetBars"
import { IndiaTileMap } from "@/components/insights/IndiaTileMap"
import { StatusDonut, TimelineChart } from "@/components/insights/charts"
import { useByState, useTimeline, useTopBuyers } from "@/components/insights/hooks"
import { TenderGridCard, TenderGridSkeleton } from "@/components/tenders/TenderCard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatINR, formatNumber } from "@/lib/format"
import { useLabels, useStates } from "@/lib/queries"
import type { SearchResponse } from "@/lib/types"

const ALL_STATUSES = ["published", "closed", "under_evaluation", "awarded", "cancelled"]
const SAMPLE = 100
const PAGE_SIZE = 12

export default function StateDetailPage() {
  const { code: rawCode = "" } = useParams()
  const code = rawCode.toUpperCase()
  const [params, setParams] = useSearchParams()
  const { can, feature } = useAuth()
  const { domainName } = useLabels()
  const states = useStates()
  const meta = states.data?.find((s) => s.code === code)
  const district = params.get("district")
  const domain = params.get("domain")
  const page = Math.max(1, Number(params.get("page")) || 1)

  const byState = useByState()
  const timeline = useTimeline(12, { states: [code] })
  const buyers = useTopBuyers(5, { states: [code] }, can("analytics.view"))
  // One call for the breakdowns: facets cover every matching tender; districts come from a sample.
  const breakdown = useQuery({
    queryKey: ["tenders", "search", "state-breakdown", code],
    queryFn: ({ signal }) =>
      http.get<SearchResponse>("/tenders/search", { states: [code], statuses: ALL_STATUSES, sort: "newest", page_size: SAMPLE }, signal),
    enabled: Boolean(code),
  })
  const listQuery = { states: [code], districts: district ? [district] : [], domains: domain ? [domain] : [], sort: "deadline", page, page_size: PAGE_SIZE }
  const list = useQuery({
    queryKey: ["tenders", "search", listQuery],
    queryFn: ({ signal }) => http.get<SearchResponse>("/tenders/search", listQuery, signal),
    placeholderData: keepPreviousData,
    enabled: Boolean(code),
  })

  const row = byState.data?.find((r) => r.state_code === code)
  const rank = byState.data && row ? [...byState.data].sort((a, b) => b.active - a.active).findIndex((r) => r.state_code === code) + 1 : null
  const districtBars = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of breakdown.data?.items ?? []) if (t.district) counts.set(t.district, (counts.get(t.district) ?? 0) + 1)
    return [...counts.entries()].map(([d, n]) => ({ key: d, label: d, count: n, href: `?district=${encodeURIComponent(d)}` }))
  }, [breakdown.data])
  const domainBars = (breakdown.data?.facets.domains ?? []).map((f) => ({
    key: f.key,
    label: f.label || domainName(f.key),
    count: f.count,
    href: `?domain=${encodeURIComponent(f.key)}`,
  }))
  const statusData = (breakdown.data?.facets.statuses ?? []).map((f) => ({ status: f.key, count: f.count }))

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    if (!("page" in patch)) next.delete("page")
    setParams(next)
  }

  if (states.isSuccess && !meta) {
    return (
      <EmptyState
        className="mt-10"
        icon={<MapPin />}
        title={`No state or UT with code "${code}"`}
        action={
          <Button asChild variant="outline">
            <Link to="/states">All states</Link>
          </Button>
        }
      />
    )
  }

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero p-6 md:p-8">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <div className="relative grid gap-6 lg:grid-cols-[1fr_280px] lg:items-center">
          <div className="space-y-3">
            <Button variant="ghost" size="sm" asChild className="-ml-2">
              <Link to="/states">
                <ArrowLeft /> All states
              </Link>
            </Button>
            {meta ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grid size-12 place-items-center rounded-xl bg-primary font-heading text-lg font-bold text-primary-foreground shadow-lg shadow-primary/30">
                    {meta.code}
                  </span>
                  <div>
                    <h1 className="font-heading text-3xl font-bold tracking-tight">{meta.name}</h1>
                    <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                      <Badge variant="outline">{meta.kind === "ut" ? "Union territory" : "State"}</Badge>
                      {meta.region} region · Capital {meta.capital} · {formatNumber(meta.districts.length)} districts
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild>
                    <Link to={`/tenders?states=${code}`}>
                      <Search /> Explore {meta.name} tenders
                    </Link>
                  </Button>
                  {feature("market_intel") && can("analytics.market") && (
                    <Button asChild variant="outline">
                      <Link to={`/market?state=${code}`}>
                        <TrendingUp /> Market intelligence
                      </Link>
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <Skeleton className="h-16 w-72" />
            )}
          </div>
          <IndiaTileMap
            className="hidden lg:block"
            values={Object.fromEntries((byState.data ?? []).map((r) => [r.state_code, r.active]))}
            metricLabel="Open tenders"
            selected={code}
            showLegend={false}
            loading={byState.isLoading}
          />
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open tenders" value={formatNumber(row?.active)} icon={<Layers />} loading={byState.isLoading} hint={rank ? `#${rank} of 36 by open tenders` : undefined} />
        <StatCard label="All tenders" value={formatNumber(row?.count)} icon={<Landmark />} tone="info" loading={byState.isLoading} />
        <StatCard label="Total value" value={formatINR(row?.value, { compact: true })} icon={<IndianRupee />} tone="success" loading={byState.isLoading} />
        <StatCard
          label="Most active domain"
          value={domainBars.length ? [...domainBars].sort((a, b) => b.count - a.count)[0].label : "—"}
          icon={<Crown />}
          tone="saffron"
          loading={breakdown.isLoading}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard
          title="Districts"
          icon={<MapPin />}
          description={
            breakdown.data && breakdown.data.total > SAMPLE
              ? `Based on the ${SAMPLE} most recent of ${formatNumber(breakdown.data.total)} tenders`
              : "Tenders by district"
          }
          loading={breakdown.isLoading}
          error={breakdown.error}
          onRetry={() => void breakdown.refetch()}
        >
          <FacetBars items={districtBars} limit={10} color="var(--chart-1)" emptyText="No district data yet" />
        </ChartCard>
        <ChartCard title="Domains" icon={<Layers />} description="All tenders in the state, by domain" loading={breakdown.isLoading} error={breakdown.error}>
          <FacetBars items={domainBars} limit={10} color="var(--chart-5)" />
        </ChartCard>
        <ChartCard title="Status" icon={<PieChart />} loading={breakdown.isLoading} error={breakdown.error}>
          {statusData.length ? <StatusDonut data={statusData} /> : <p className="py-6 text-center text-sm text-muted-foreground">No tenders yet</p>}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard
          className={can("analytics.view") ? "xl:col-span-2" : "xl:col-span-3"}
          title="Last 12 months"
          icon={<TrendingUp />}
          loading={timeline.isLoading}
          error={timeline.error}
          onRetry={() => void timeline.refetch()}
        >
          {timeline.data && <TimelineChart data={timeline.data} />}
        </ChartCard>
        {can("analytics.view") && (
          <ChartCard title="Top buyers" icon={<Building2 />} loading={buyers.isLoading} error={buyers.error}>
            {buyers.data?.length ? (
              <ol className="space-y-3">
                {buyers.data.map((b, i) => (
                  <li key={b.org_id ?? b.org_name} className="flex items-center gap-3">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{b.org_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatNumber(b.count)} tenders · {formatINR(b.value, { compact: true })}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">No buyers yet</p>
            )}
          </ChartCard>
        )}
      </div>

      <section className="space-y-4" aria-labelledby="state-tenders">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="state-tenders" className="font-heading text-xl font-semibold">
              Open tenders{meta && ` in ${meta.name}`}
            </h2>
            <p className="text-sm text-muted-foreground">Closing soonest first</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {district && (
              <Badge variant="secondary" className="h-7 gap-1 pr-1">
                {district}
                <button type="button" aria-label={`Remove district ${district}`} onClick={() => set({ district: null })} className="grid size-5 place-items-center rounded-full hover:bg-foreground/10">
                  <X className="size-3" />
                </button>
              </Badge>
            )}
            {domain && (
              <Badge variant="secondary" className="h-7 gap-1 pr-1">
                {domainName(domain)}
                <button type="button" aria-label={`Remove domain ${domainName(domain)}`} onClick={() => set({ domain: null })} className="grid size-5 place-items-center rounded-full hover:bg-foreground/10">
                  <X className="size-3" />
                </button>
              </Badge>
            )}
            <Button asChild variant="outline" size="sm">
              <Link
                to={`/tenders?${new URLSearchParams({
                  states: code,
                  ...(district ? { districts: district } : {}),
                  ...(domain ? { domains: domain } : {}),
                  sort: "deadline",
                }).toString()}`}
              >
                Open in Explore <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>
        {list.isLoading ? (
          <TenderGridSkeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : !list.data?.items.length ? (
          <EmptyState
            icon={<Search />}
            title="No open tenders here right now"
            description={district || domain ? "Try removing the district or domain filter." : "Watch this page: new tenders appear as soon as they're published."}
          />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {list.data.items.map((t) => (
                <TenderGridCard key={t.id} tender={t} />
              ))}
            </div>
            <PageControls page={page} pageSize={PAGE_SIZE} total={list.data.total} onPageChange={(p) => set({ page: p > 1 ? String(p) : null })} />
          </>
        )}
      </section>
    </div>
  )
}
