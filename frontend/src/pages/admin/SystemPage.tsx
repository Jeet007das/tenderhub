import { useQuery } from "@tanstack/react-query"
import { Activity, CheckCircle2, CircleAlert, Gauge, RefreshCw, Server, XCircle } from "lucide-react"

import type { ServiceHealth, SystemHealth } from "@/components/admin/types"
import { latencyTone } from "@/components/admin/utils"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ErrorState } from "@/components/common/States"
import { ToneBadge } from "@/components/common/StatusBadge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { http } from "@/lib/api"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

const REFRESH_MS = 15_000

const TONE_TEXT = { success: "text-success", warning: "text-warning", danger: "text-destructive", neutral: "text-muted-foreground" }

function ServiceCard({ s }: { s: ServiceHealth }) {
  const up = s.status === "up"
  const checks = Object.entries(s.checks ?? {})
  const tone = latencyTone(s.latency_ms)
  return (
    <Card data-testid={`service-${s.name}`} className={cn("card-hover gap-3", !up && "border-destructive/40 bg-destructive/5")}>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2.5 capitalize">
            <span className="relative flex size-2.5">
              {up && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />}
              <span className={cn("relative inline-flex size-2.5 rounded-full", up ? "bg-success" : "bg-destructive")} />
            </span>
            {s.name}
          </CardTitle>
          <ToneBadge tone={up ? "success" : "danger"}>{up ? "Up" : "Down"}</ToneBadge>
        </div>
        <p className="truncate font-mono text-[11px] text-muted-foreground">{s.url}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-baseline gap-1.5">
          <span className={cn("text-2xl font-bold tabular", TONE_TEXT[tone])}>{s.latency_ms == null ? "—" : Math.round(s.latency_ms)}</span>
          <span className="text-xs text-muted-foreground">ms latency</span>
        </div>
        {checks.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {checks.map(([k, ok]) => (
              <li
                key={k}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs",
                  ok ? "border-success/30 text-success" : "border-destructive/40 bg-destructive/10 text-destructive",
                )}
              >
                {ok ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                {k}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{up ? "No dependency checks reported." : "Service unreachable."}</p>
        )}
      </CardContent>
    </Card>
  )
}

export default function SystemPage() {
  const health = useQuery({
    queryKey: ["admin", "system-health"],
    queryFn: () => http.get<SystemHealth>("/system/health"),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  })
  const services = health.data?.services ?? []
  const up = services.filter((s) => s.status === "up").length
  const down = services.length - up
  const latencies = services.map((s) => s.latency_ms).filter((x): x is number => x != null)
  const avg = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null
  const failingChecks = services.flatMap((s) => Object.entries(s.checks ?? {}).filter(([, ok]) => !ok).map(([k]) => `${s.name}: ${k}`))
  const healthy = services.length > 0 && down === 0 && failingChecks.length === 0

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="System health"
        description={`Live status of every microservice behind the gateway. Refreshes every ${REFRESH_MS / 1000} seconds.`}
        actions={
          <Button variant="outline" onClick={() => health.refetch()} disabled={health.isFetching}>
            <RefreshCw className={cn(health.isFetching && "animate-spin")} /> Refresh
          </Button>
        }
      />
      {health.isError && !health.data ? (
        <ErrorState error={health.error} onRetry={() => health.refetch()} />
      ) : (
        <>
          {health.isLoading ? (
            <Skeleton className="mb-6 h-20 rounded-xl" />
          ) : (
            <div
              role="status"
              className={cn(
                "mb-6 flex items-center gap-4 rounded-xl border p-4",
                healthy ? "border-success/30 bg-success/10" : down ? "border-destructive/30 bg-destructive/10" : "border-warning/40 bg-warning/10",
              )}
            >
              <div className={cn("grid size-11 place-items-center rounded-full", healthy ? "bg-success/15 text-success" : down ? "bg-destructive/15 text-destructive" : "bg-warning/15 text-warning")}>
                {healthy ? <CheckCircle2 /> : down ? <XCircle /> : <CircleAlert />}
              </div>
              <div className="min-w-0">
                <p className="font-semibold">
                  {healthy ? "All systems operational" : down ? `${down} of ${services.length} services down` : "Degraded: some dependency checks are failing"}
                </p>
                <p className="truncate text-sm text-muted-foreground">
                  {failingChecks.length ? `Failing: ${failingChecks.join(", ")}` : "Gateway, services and their dependencies respond normally."}
                  {health.dataUpdatedAt > 0 && ` · Checked ${new Date(health.dataUpdatedAt).toLocaleTimeString()}`}
                </p>
              </div>
            </div>
          )}
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Services" value={formatNumber(services.length)} loading={health.isLoading} icon={<Server />} />
            <StatCard label="Up" value={formatNumber(up)} loading={health.isLoading} icon={<Activity />} tone="success" />
            <StatCard label="Down" value={formatNumber(down)} loading={health.isLoading} icon={<XCircle />} tone="danger" />
            <StatCard label="Avg latency" value={avg == null ? "—" : `${Math.round(avg)} ms`} loading={health.isLoading} icon={<Gauge />} tone="info" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {health.isLoading
              ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-44 rounded-xl" />)
              : services.map((s) => <ServiceCard key={s.name} s={s} />)}
          </div>
        </>
      )}
    </>
  )
}
