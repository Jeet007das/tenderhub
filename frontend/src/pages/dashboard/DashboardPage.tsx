import {
  Activity,
  ArrowRight,
  Bookmark,
  CalendarClock,
  ClipboardList,
  FilePlus2,
  Gavel,
  IndianRupee,
  Landmark,
  Map as MapIcon,
  PieChart,
  Search,
  Sparkles,
  Target,
  Trophy,
  TrendingUp,
} from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { Link } from "react-router"

import { StatCard } from "@/components/common/StatCard"
import { EmptyState } from "@/components/common/States"
import { ChartCard } from "@/components/insights/ChartCard"
import { IndiaTileMap } from "@/components/insights/IndiaTileMap"
import { DomainBarChart, StatusDonut, TimelineChart } from "@/components/insights/charts"
import {
  useBidderMetrics,
  useByDomain,
  useByState,
  useClosingSoon,
  useOverview,
  useRecommendations,
  useStatusCounts,
  useTimeline,
} from "@/components/insights/hooks"
import { DeadlineChip } from "@/components/tenders/DeadlineChip"
import { DomainGlyph, TenderGridCard } from "@/components/tenders/TenderCard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useAuth } from "@/lib/auth"
import { formatDate, formatINR, formatNumber, formatPct, titleCase } from "@/lib/format"

// Known role-specific counters from /metrics/overview `my`; unknown keys fall back to title case.
const MY_COUNTERS: Record<string, { label: string; to?: string }> = {
  watchlist: { label: "Watching", to: "/watchlist" },
  saved_searches: { label: "Saved searches", to: "/saved-searches" },
  drafts: { label: "Draft tenders", to: "/manage/tenders?status=draft" },
  published: { label: "Published tenders", to: "/manage/tenders?status=published" },
  awaiting_evaluation: { label: "Awaiting evaluation", to: "/evaluation" },
  awarded: { label: "Awarded tenders", to: "/manage/tenders?status=awarded" },
  bid_drafts: { label: "Bid drafts", to: "/bids?status=draft" },
  bids_submitted: { label: "Bids submitted", to: "/bids" },
  bids_won: { label: "Bids won", to: "/bids?status=awarded" },
  bids_pending: { label: "Bids pending", to: "/bids" },
  win_rate: { label: "Win rate" },
}

function greeting(hour: number) {
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

function pctChange(now: number, before: number): number | undefined {
  if (!before) return undefined
  return Math.round(((now - before) / before) * 1000) / 10
}

function QuickAction({ to, icon, label, hint }: { to: string; icon: ReactNode; label: string; hint: string }) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 rounded-xl border bg-card/80 px-4 py-3 backdrop-blur transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
    >
      <span className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{hint}</span>
      </span>
      <ArrowRight className="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
    </Link>
  )
}

function BidderPanel() {
  const q = useBidderMetrics()
  const d = q.data
  // win_rate is a percentage (0–100), null until something has been decided.
  const rate = d?.win_rate ?? null
  return (
    <ChartCard
      title="Your bidding"
      icon={<Gavel />}
      description="Across all your organisation's bids"
      loading={q.isLoading}
      error={q.error}
      onRetry={() => void q.refetch()}
      action={
        <Button asChild variant="ghost" size="sm">
          <Link to="/bids">
            My bids <ArrowRight />
          </Link>
        </Button>
      }
    >
      {d && (
        <div className="space-y-4">
          <div className="grid grid-cols-4 gap-2 text-center">
            {[
              ["Submitted", d.submitted, "text-primary"],
              ["Pending", d.pending, "text-info"],
              ["Won", d.won, "text-success"],
              ["Lost", d.lost, "text-muted-foreground"],
            ].map(([label, value, tone]) => (
              <div key={label as string} className="rounded-lg border bg-muted/30 px-2 py-2">
                <p className={`font-heading text-xl font-bold tabular ${tone}`}>{formatNumber(value as number)}</p>
                <p className="text-[11px] text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-muted-foreground">Win rate</span>
              <span className="font-heading text-lg font-bold tabular">{rate === null ? "—" : formatPct(rate)}</span>
            </div>
            <Progress value={rate ?? 0} aria-label="Win rate" />
          </div>
          <div className="flex items-center justify-between rounded-lg bg-gradient-to-r from-success/15 to-transparent px-3 py-2">
            <span className="flex items-center gap-2 text-sm">
              <Trophy className="size-4 text-success" aria-hidden /> Value won
            </span>
            <span className="font-heading font-bold tabular">{formatINR(d.value_won, { compact: true })}</span>
          </div>
        </div>
      )}
    </ChartCard>
  )
}

function Recommendations() {
  const q = useRecommendations(6)
  const items = q.data ?? []
  return (
    <ChartCard
      title="Recommended for you"
      icon={<Sparkles />}
      description="Open tenders that match your organisation's domains, states and size"
      loading={q.isLoading}
      error={q.error}
      onRetry={() => void q.refetch()}
      contentClassName="pt-1"
      action={
        <Button asChild variant="ghost" size="sm">
          <Link to="/tenders">
            Explore <ArrowRight />
          </Link>
        </Button>
      }
    >
      {items.length === 0 ? (
        <EmptyState
          className="py-8"
          icon={<Target />}
          title="No recommendations yet"
          description="Add domains and states served to your organisation profile to get matched tenders."
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.slice(0, 6).map((t) => (
            <TenderGridCard key={t.id} tender={t} />
          ))}
        </div>
      )}
    </ChartCard>
  )
}

function ClosingSoon() {
  const q = useClosingSoon(7, 8)
  const items = q.data ?? []
  return (
    <ChartCard
      title="Closing soon"
      icon={<CalendarClock />}
      description="Open tenders with deadlines in the next 7 days"
      loading={q.isLoading}
      error={q.error}
      onRetry={() => void q.refetch()}
      action={
        <Button asChild variant="ghost" size="sm">
          <Link to="/tenders?sort=deadline">
            All <ArrowRight />
          </Link>
        </Button>
      }
    >
      {items.length === 0 ? (
        <EmptyState className="py-8" icon={<CalendarClock />} title="Nothing closing this week" />
      ) : (
        <ul className="divide-y">
          {items.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <DomainGlyph domainKey={t.domain_key} className="size-8 rounded-lg [&_svg]:size-4" />
              <div className="min-w-0 flex-1">
                <Link to={`/tenders/${t.id}`} className="line-clamp-1 text-sm font-medium hover:text-primary">
                  {t.title}
                </Link>
                <p className="truncate text-xs text-muted-foreground">
                  {t.state_name} · {formatINR(t.estimated_value, { compact: true })}
                </p>
              </div>
              <DeadlineChip deadline={t.bid_submission_end} />
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  )
}

export default function DashboardPage() {
  const { user, can, feature } = useAuth()
  const [now] = useState(() => new Date())
  const orgType = user?.organization?.type
  const hasOrg = orgType === "buyer" || orgType === "vendor"
  const [scope, setScope] = useState<"all" | "mine">("all")
  const [timelineMetric, setTimelineMetric] = useState<"count" | "value">("count")
  const isVendor = can("bid.submit")
  const isBuyer = can("tender.create")
  const canEvaluate = can(["bid.evaluate", "bid.award"], { any: true }) && feature("evaluation")

  const overview = useOverview({ scope })
  const byState = useByState({ scope })
  const byDomain = useByDomain({ scope })
  const timeline = useTimeline(12, { scope })
  const status = useStatusCounts({ scope })

  const o = overview.data
  const stateValues = useMemo(
    () => Object.fromEntries((byState.data ?? []).map((s) => [s.state_code, s.active])),
    [byState.data],
  )
  const firstName = user?.full_name?.split(" ")[0] ?? "there"
  const trend = o ? pctChange(o.published_this_month, o.published_last_month) : undefined
  const myCounters = Object.entries(o?.my ?? {}).filter(([, v]) => v !== null && v !== undefined)

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero p-6 md:p-8">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <div className="relative flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between">
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{formatDate(now, "EEEE, d MMMM yyyy")}</p>
            <h1 className="font-heading text-3xl font-bold tracking-tight md:text-4xl">
              {greeting(now.getHours())}, <span className="text-gradient">{firstName}</span>
            </h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {user?.organization ? (
                <>
                  {user.organization.name}
                  <Badge variant="outline" className="capitalize">
                    {user.organization.type}
                  </Badge>
                </>
              ) : (
                "TenderHub platform"
              )}
              {user?.roles.map((r) => (
                <Badge key={r.key} variant="secondary">
                  {r.name}
                </Badge>
              ))}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:w-[560px]">
            <QuickAction to="/tenders" icon={<Search />} label="Explore tenders" hint="Search across all states and domains" />
            {isBuyer ? (
              <QuickAction to="/manage/tenders/new" icon={<FilePlus2 />} label="Publish a tender" hint="Guided wizard with BOQ and documents" />
            ) : isVendor ? (
              <QuickAction to="/bids" icon={<ClipboardList />} label="My bids" hint="Drafts, submissions and results" />
            ) : (
              <QuickAction to="/states" icon={<MapIcon />} label="Statewise view" hint="Tender activity across India" />
            )}
            {feature("watchlist") && <QuickAction to="/watchlist" icon={<Bookmark />} label="Watchlist" hint="Tenders you're tracking" />}
            {can("ai.chat") && feature("ai_chat") ? (
              <QuickAction to="/assistant" icon={<Sparkles />} label="Ask the AI assistant" hint="Questions about tenders and rules" />
            ) : (
              <QuickAction to="/calendar" icon={<CalendarClock />} label="Calendar" hint="Upcoming deadlines" />
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-heading text-lg font-semibold">
          {scope === "mine" ? `${user?.organization?.name ?? "My organisation"} at a glance` : "Market at a glance"}
        </h2>
        {hasOrg && (
          <ToggleGroup type="single" variant="outline" size="sm" value={scope} onValueChange={(v) => v && setScope(v as "all" | "mine")} aria-label="Dashboard scope">
            <ToggleGroupItem value="all">All of India</ToggleGroupItem>
            <ToggleGroupItem value="mine">{orgType === "buyer" ? "My tenders" : "My bids"}</ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open tenders"
          value={formatNumber(o?.active_tenders)}
          icon={<Activity />}
          loading={overview.isLoading}
          trend={trend !== undefined ? { value: trend, label: "published vs last month" } : undefined}
          hint={o ? `${formatNumber(o.published_this_month)} published this month` : undefined}
        />
        <StatCard
          label="Open value"
          value={formatINR(o?.active_value, { compact: true })}
          icon={<IndianRupee />}
          tone="success"
          loading={overview.isLoading}
          hint={o ? `${formatNumber(o.states_covered)} states and UTs` : undefined}
        />
        <StatCard
          label="Closing this week"
          value={formatNumber(o?.closing_this_week)}
          icon={<CalendarClock />}
          tone="danger"
          loading={overview.isLoading}
          hint="Bid deadlines in the next 7 days"
        />
        <StatCard
          label="Awarded this year"
          value={formatINR(o?.awarded_value_ytd, { compact: true })}
          icon={<Trophy />}
          tone="saffron"
          loading={overview.isLoading}
          hint={o ? `${o.avg_bids_per_tender?.toFixed(1) ?? "—"} bids per tender on average` : undefined}
        />
      </div>

      {myCounters.length > 0 && (
        <Card size="sm" className="bg-gradient-to-r from-primary/5 via-transparent to-saffron/5">
          <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <p className="text-xs font-semibold tracking-wider text-primary uppercase">Your numbers</p>
            {myCounters.map(([k, v]) => {
              const meta = MY_COUNTERS[k]
              const body = (
                <>
                  <p className="font-heading text-xl font-bold tabular">
                    {/value|amount/.test(k) ? formatINR(v, { compact: true }) : /rate|pct/.test(k) ? formatPct(v) : formatNumber(v)}
                  </p>
                  <p className="text-xs text-muted-foreground">{meta?.label ?? titleCase(k)}</p>
                </>
              )
              return meta?.to ? (
                <Link key={k} to={meta.to} className="rounded-md transition hover:text-primary">
                  {body}
                </Link>
              ) : (
                <div key={k}>{body}</div>
              )
            })}
          </CardContent>
        </Card>
      )}

      {(isBuyer || canEvaluate) && (
        <div className="grid gap-3 md:grid-cols-3">
          {isBuyer && (
            <QuickAction to="/manage/tenders" icon={<Landmark />} label="My tenders" hint="Drafts, published, corrigenda and awards" />
          )}
          {isBuyer && <QuickAction to="/manage/tenders/new" icon={<FilePlus2 />} label="New tender" hint="Start the 7-step wizard" />}
          {canEvaluate && <QuickAction to="/evaluation" icon={<Gavel />} label="Evaluation queue" hint="Closed tenders waiting for scores" />}
        </div>
      )}

      {isVendor && feature("bidding") && (
        <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
          <Recommendations />
          {can("bid.view_own") && <BidderPanel />}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard
          className="xl:col-span-3"
          title="Open tenders across India"
          icon={<MapIcon />}
          description="Tap a state to see its tenders"
          error={byState.error}
          onRetry={() => void byState.refetch()}
          action={
            feature("statewise") ? (
              <Button asChild variant="ghost" size="sm">
                <Link to="/states">
                  Statewise <ArrowRight />
                </Link>
              </Button>
            ) : undefined
          }
        >
          <IndiaTileMap values={stateValues} metricLabel="Open tenders" loading={byState.isLoading} />
        </ChartCard>
        <ChartCard
          className="xl:col-span-2"
          title="By status"
          icon={<PieChart />}
          loading={status.isLoading}
          error={status.error}
          onRetry={() => void status.refetch()}
        >
          {status.data && <StatusDonut data={status.data} />}
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard
          className="xl:col-span-3"
          title="Last 12 months"
          icon={<TrendingUp />}
          description={timelineMetric === "count" ? "Tenders published and awarded each month" : "Value published each month"}
          loading={timeline.isLoading}
          error={timeline.error}
          onRetry={() => void timeline.refetch()}
          action={
            <ToggleGroup type="single" variant="outline" size="sm" value={timelineMetric} onValueChange={(v) => v && setTimelineMetric(v as "count" | "value")} aria-label="Timeline metric">
              <ToggleGroupItem value="count">Count</ToggleGroupItem>
              <ToggleGroupItem value="value">Value</ToggleGroupItem>
            </ToggleGroup>
          }
        >
          {timeline.data && <TimelineChart data={timeline.data} metric={timelineMetric} />}
        </ChartCard>
        <div className="xl:col-span-2">
          <ClosingSoon />
        </div>
      </div>

      <ChartCard
        title="Top domains"
        icon={<Activity />}
        description="Open tenders by domain"
        loading={byDomain.isLoading}
        error={byDomain.error}
        onRetry={() => void byDomain.refetch()}
        action={
          can("analytics.view") && feature("analytics") ? (
            <Button asChild variant="ghost" size="sm">
              <Link to="/analytics">
                Analytics <ArrowRight />
              </Link>
            </Button>
          ) : undefined
        }
      >
        {byDomain.data ? <DomainBarChart data={byDomain.data} metric="active" limit={10} /> : <Skeleton className="h-64" />}
      </ChartCard>
    </div>
  )
}
