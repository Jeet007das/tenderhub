// A vendor's bids: win/loss stats, monthly activity and the bid register by status.
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Award, FileClock, Gavel, Search, Send, Trophy } from "lucide-react"
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts"
import { Link, useSearchParams } from "react-router"

import { DataTable, PageControls, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { BidStatusBadge, ToneBadge } from "@/components/common/StatusBadge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { http } from "@/lib/api"
import { deadlineLabel, formatDate, formatDateTime, formatINR, formatNumber } from "@/lib/format"
import type { BidStatus, BidSummary, Page } from "@/lib/types"

interface BidderMetrics {
  submitted: number
  won: number
  lost: number
  pending: number
  win_rate: number | null
  value_won: number | null
  by_domain?: { domain_key?: string; domain_name?: string; count?: number; won?: number }[]
  by_month?: { month: string; submitted?: number; won?: number; count?: number }[]
}

const TABS: { key: "all" | BidStatus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "submitted", label: "Submitted" },
  { key: "technically_qualified", label: "Qualified" },
  { key: "awarded", label: "Won" },
  { key: "not_awarded", label: "Not awarded" },
  { key: "disqualified", label: "Disqualified" },
  { key: "withdrawn", label: "Withdrawn" },
]
const PAGE_SIZE = 20
const DEADLINE_TONE = { danger: "danger", warning: "warning", ok: "success", muted: "neutral" } as const

const chartConfig = {
  submitted: { label: "Submitted", color: "var(--chart-1)" },
  won: { label: "Won", color: "var(--chart-2)" },
} satisfies ChartConfig

export default function MyBidsPage() {
  const [params, setParams] = useSearchParams()
  const status = (TABS.find((t) => t.key === params.get("status"))?.key ?? "all") as (typeof TABS)[number]["key"]
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1)

  const metrics = useQuery({ queryKey: ["metrics", "bidder"], queryFn: () => http.get<BidderMetrics>("/metrics/bidder"), retry: false })
  const list = useQuery({
    queryKey: ["bids", "mine", status, page],
    queryFn: () => http.get<Page<BidSummary>>("/bids/mine", { status: status === "all" ? undefined : status, page, page_size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  })

  const m = metrics.data
  const winRate = m?.win_rate != null ? (m.win_rate <= 1 ? m.win_rate * 100 : m.win_rate) : null
  const months = (m?.by_month ?? []).filter((r) => typeof r.month === "string").slice(-12)

  const columns: Column<BidSummary>[] = [
    {
      key: "tender",
      header: "Tender",
      cell: (b) => (
        <div className="min-w-0 max-w-[420px] space-y-0.5">
          <p className="line-clamp-2 font-medium">{b.tender_title}</p>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{b.tender_reference_no}</span> · {b.buyer_org_name}
          </p>
        </div>
      ),
    },
    {
      key: "deadline",
      header: "Closes",
      cell: (b) => {
        const d = deadlineLabel(b.bid_submission_end)
        return (
          <div className="space-y-0.5">
            <p className="text-sm tabular">{formatDate(b.bid_submission_end)}</p>
            {b.status === "draft" && <ToneBadge tone={DEADLINE_TONE[d.tone]}>{d.text}</ToneBadge>}
          </div>
        )
      },
    },
    {
      key: "amount",
      header: "Bid value",
      className: "text-right tabular",
      headerClassName: "text-right",
      cell: (b) => formatINR(b.total_amount ?? b.quoted_amount),
    },
    {
      key: "rank",
      header: "Rank",
      className: "text-center",
      headerClassName: "text-center",
      cell: (b) =>
        b.rank ? (
          <span className={b.rank === 1 ? "font-bold text-success" : "font-medium"}>L{b.rank}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "submitted",
      header: "Submitted",
      cell: (b) => <span className="text-sm text-muted-foreground">{b.submitted_at ? formatDateTime(b.submitted_at) : "Not yet"}</span>,
    },
    { key: "status", header: "Status", cell: (b) => <BidStatusBadge status={b.status} /> },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Bidding"
        title="My bids"
        description="Every bid your organisation has prepared, submitted or won."
        actions={
          <Button asChild variant="outline">
            <Link to="/tenders">
              <Search /> Find tenders
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Submitted" value={formatNumber(m?.submitted ?? 0)} icon={<Send className="size-5" />} loading={metrics.isLoading} />
        <StatCard
          label="Awaiting result"
          value={formatNumber(m?.pending ?? 0)}
          icon={<FileClock className="size-5" />}
          tone="info"
          loading={metrics.isLoading}
        />
        <StatCard
          label="Win rate"
          value={winRate != null ? `${winRate.toFixed(0)}%` : "—"}
          hint={m ? `${m.won} won · ${m.lost} lost` : undefined}
          icon={<Trophy className="size-5" />}
          tone="saffron"
          loading={metrics.isLoading}
        />
        <StatCard
          label="Value won"
          value={formatINR(m?.value_won ?? 0)}
          icon={<Award className="size-5" />}
          tone="success"
          loading={metrics.isLoading}
        />
      </div>

      {months.length > 1 && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Bidding activity</CardTitle>
            <CardDescription>Bids submitted and won per month</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={chartConfig} className="h-52 w-full">
              <BarChart data={months.map((r) => ({ month: r.month, submitted: r.submitted ?? r.count ?? 0, won: r.won ?? 0 }))}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="submitted" fill="var(--color-submitted)" radius={4} />
                <Bar dataKey="won" fill="var(--color-won)" radius={4} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      <div className="mt-6 mb-4">
        <Tabs
          value={status}
          onValueChange={(v) =>
            setParams((p) => {
              const n = new URLSearchParams(p)
              if (v === "all") n.delete("status")
              else n.set("status", v)
              n.delete("page")
              return n
            })
          }
        >
          <TabsList className="h-auto flex-wrap">
            {TABS.map((t) => (
              <TabsTrigger key={t.key} value={t.key}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={list.data?.items}
            rowKey={(b) => b.id}
            rowHref={(b) => `/bids/${b.id}`}
            loading={list.isLoading}
            empty={
              <EmptyState
                icon={<Gavel />}
                title={status === "all" ? "No bids yet" : "No bids with this status"}
                description="Open a tender and choose “Prepare bid” to start one. Drafts save automatically."
                action={
                  <Button asChild>
                    <Link to="/tenders">
                      <Search /> Browse open tenders
                    </Link>
                  </Button>
                }
              />
            }
          />
          {list.data && list.data.total > PAGE_SIZE && (
            <PageControls
              page={page}
              pageSize={PAGE_SIZE}
              total={list.data.total}
              onPageChange={(p) =>
                setParams((prev) => {
                  const n = new URLSearchParams(prev)
                  n.set("page", String(p))
                  return n
                })
              }
              className="mt-4"
            />
          )}
        </>
      )}
    </>
  )
}
