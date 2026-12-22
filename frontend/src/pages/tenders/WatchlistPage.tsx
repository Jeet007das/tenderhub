import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Bookmark, CalendarClock, LayoutGrid, List, Search } from "lucide-react"
import { useMemo } from "react"
import { Link, useSearchParams } from "react-router"

import { PageControls } from "@/components/common/DataTable"
import { Guard } from "@/components/common/Guard"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ErrorState, EmptyState } from "@/components/common/States"
import { TenderGridCard, TenderGridSkeleton, TenderListRow } from "@/components/tenders/TenderCard"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { http } from "@/lib/api"
import { daysLeft, formatINR, formatNumber } from "@/lib/format"
import type { Page, TenderCard } from "@/lib/types"

const PAGE_SIZE = 24

export default function WatchlistPage() {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get("page")) || 1)
  const view = params.get("view") === "list" ? "list" : "grid"
  const query = useQuery({
    queryKey: ["watchlist", page],
    queryFn: ({ signal }) => http.get<Page<TenderCard>>("/watchlist", { page, page_size: PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
  })
  const items = useMemo(() => query.data?.items ?? [], [query.data])
  const stats = useMemo(() => {
    const open = items.filter((t) => t.status === "published")
    const closingWeek = open.filter((t) => {
      const d = daysLeft(t.bid_submission_end)
      return d !== null && d >= 0 && d <= 7
    })
    return { open: open.length, closingWeek: closingWeek.length, value: open.reduce((s, t) => s + (t.estimated_value ?? 0), 0) }
  }, [items])
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  return (
    <Guard feature="watchlist">
      <PageHeader
        eyebrow="Your shortlist"
        title="Watchlist"
        description="Tenders you're tracking. You'll get reminders before their deadlines."
        actions={
          <>
            <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => v && set("view", v === "list" ? "list" : null)} aria-label="Layout">
              <ToggleGroupItem value="grid" aria-label="Grid view">
                <LayoutGrid />
              </ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label="List view">
                <List />
              </ToggleGroupItem>
            </ToggleGroup>
            <Button asChild variant="outline">
              <Link to="/calendar?scope=watchlist">
                <CalendarClock /> Deadlines calendar
              </Link>
            </Button>
          </>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Watching" value={formatNumber(query.data?.total ?? 0)} icon={<Bookmark />} loading={query.isLoading} />
        <StatCard label="Closing in 7 days (this page)" value={formatNumber(stats.closingWeek)} tone="danger" icon={<CalendarClock />} loading={query.isLoading} />
        <StatCard label="Open value (this page)" value={formatINR(stats.value, { compact: true })} tone="success" hint={`${stats.open} open tenders`} loading={query.isLoading} />
      </div>
      {query.isLoading ? (
        <TenderGridSkeleton />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bookmark />}
          title="Your watchlist is empty"
          description="Tap the bookmark on any tender to track it here and get deadline reminders."
          action={
            <Button asChild>
              <Link to="/tenders">
                <Search /> Explore tenders
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          {view === "grid" ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((t) => (
                <TenderGridCard key={t.id} tender={{ ...t, is_watched: true }} />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((t) => (
                <TenderListRow key={t.id} tender={{ ...t, is_watched: true }} />
              ))}
            </div>
          )}
          <PageControls page={page} pageSize={PAGE_SIZE} total={query.data?.total ?? 0} onPageChange={(p) => set("page", p > 1 ? String(p) : null)} />
        </>
      )}
    </Guard>
  )
}
