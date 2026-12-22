import { keepPreviousData, useQuery } from "@tanstack/react-query"
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isToday,
  parse,
  startOfMonth,
  startOfWeek,
} from "date-fns"
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react"
import { useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"

import { Guard } from "@/components/common/Guard"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState, EmptyState } from "@/components/common/States"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime, fromNow } from "@/lib/format"
import type { CalendarEvent } from "@/lib/types"
import { cn } from "@/lib/utils"

type EventType = CalendarEvent["type"]
type Scope = "watchlist" | "mine" | "all"

const EVENT_TYPES: Record<EventType, { label: string; dot: string; pill: string }> = {
  bid_submission_end: { label: "Bid deadline", dot: "bg-destructive", pill: "bg-destructive/10 text-destructive border-destructive/20" },
  bid_opening: { label: "Bid opening", dot: "bg-primary", pill: "bg-primary/10 text-primary border-primary/20" },
  prebid_meeting: { label: "Pre-bid meeting", dot: "bg-info", pill: "bg-info/12 text-info border-info/25" },
  clarification_end: {
    label: "Clarifications close",
    dot: "bg-warning",
    pill: "bg-warning/15 text-warning-foreground dark:text-warning border-warning/30",
  },
}
const TYPE_KEYS = Object.keys(EVENT_TYPES) as EventType[]
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

function EventLink({ e, compact }: { e: CalendarEvent; compact?: boolean }) {
  const meta = EVENT_TYPES[e.type]
  return (
    <Link
      to={`/tenders/${e.tender_id}`}
      className={cn(
        "group flex items-start gap-2 rounded-md border px-2 py-1 transition-colors hover:brightness-95",
        meta.pill,
        compact && "py-0.5 text-[11px]",
      )}
      title={`${meta.label}: ${e.title}`}
    >
      <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", meta.dot)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate font-medium", compact ? "text-[11px]" : "text-sm")}>
          {compact ? `${format(new Date(e.at), "HH:mm")} ${e.title}` : e.title}
        </span>
        {!compact && (
          <span className="block text-[11px] opacity-80">
            {meta.label} · {format(new Date(e.at), "HH:mm")} · {e.reference_no} · {e.state_code}
          </span>
        )}
      </span>
    </Link>
  )
}

export default function CalendarPage() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const [today] = useState(() => new Date())
  const monthParam = params.get("month")
  const month = useMemo(() => {
    const d = monthParam ? parse(monthParam, "yyyy-MM", today) : today
    return Number.isNaN(d.getTime()) ? startOfMonth(today) : startOfMonth(d)
  }, [monthParam, today])
  const scope = (["watchlist", "mine", "all"] as const).includes(params.get("scope") as Scope) ? (params.get("scope") as Scope) : "watchlist"
  const hideParam = params.get("hide") ?? ""
  const hidden = useMemo(() => new Set(hideParam.split(",").filter(Boolean)), [hideParam])

  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 })
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd })

  const query = useQuery({
    queryKey: ["calendar", scope, format(gridStart, "yyyy-MM-dd"), format(gridEnd, "yyyy-MM-dd")],
    queryFn: ({ signal }) =>
      http.get<CalendarEvent[]>(
        "/calendar",
        { from: format(gridStart, "yyyy-MM-dd"), to: format(gridEnd, "yyyy-MM-dd'T'23:59:59"), scope },
        signal,
      ),
    placeholderData: keepPreviousData,
  })
  const events = useMemo(
    () =>
      (query.data ?? [])
        .filter((e) => !hidden.has(e.type))
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()),
    [query.data, hidden],
  )
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const e of events) {
      const k = format(new Date(e.at), "yyyy-MM-dd")
      map.set(k, [...(map.get(k) ?? []), e])
    }
    return map
  }, [events])
  const upcoming = events.filter((e) => new Date(e.at).getTime() >= today.getTime()).slice(0, 8)
  const typeCounts = TYPE_KEYS.map((t) => ({ t, n: (query.data ?? []).filter((e) => e.type === t && isSameMonth(new Date(e.at), month)).length }))

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }
  const toggleType = (t: EventType) => {
    const next = new Set(hidden)
    if (next.has(t)) next.delete(t)
    else next.add(t)
    set({ hide: [...next].join(",") || null })
  }

  return (
    <Guard feature="calendar">
      <PageHeader
        eyebrow="Deadlines"
        title="Tender calendar"
        description="Bid deadlines, openings, pre-bid meetings and clarification cut-offs at a glance."
        actions={
          <ToggleGroup type="single" variant="outline" value={scope} onValueChange={(v) => v && set({ scope: v === "watchlist" ? null : v })} aria-label="Calendar scope">
            <ToggleGroupItem value="watchlist">Watchlist</ToggleGroupItem>
            {can(["tender.create", "bid.submit"], { any: true }) && <ToggleGroupItem value="mine">Mine</ToggleGroupItem>}
            <ToggleGroupItem value="all">All tenders</ToggleGroupItem>
          </ToggleGroup>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <Card className="gap-0 overflow-hidden py-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-hero px-4 py-3">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => set({ month: format(addMonths(month, -1), "yyyy-MM") })}>
                <ChevronLeft />
              </Button>
              <h2 className="min-w-40 text-center font-heading text-lg font-semibold" aria-live="polite">
                {format(month, "MMMM yyyy")}
              </h2>
              <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => set({ month: format(addMonths(month, 1), "yyyy-MM") })}>
                <ChevronRight />
              </Button>
              <Button variant="outline" size="sm" className="ml-2" onClick={() => set({ month: null })} disabled={isSameMonth(month, today)}>
                Today
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Event types">
              {TYPE_KEYS.map((t) => {
                const on = !hidden.has(t)
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleType(t)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition",
                      on ? EVENT_TYPES[t].pill : "border-dashed text-muted-foreground opacity-60",
                    )}
                  >
                    <span className={cn("size-2 rounded-full", EVENT_TYPES[t].dot)} aria-hidden />
                    {EVENT_TYPES[t].label}
                  </button>
                )
              })}
            </div>
          </div>
          {query.isError ? (
            <ErrorState className="m-4" error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <div role="grid" aria-label={format(month, "MMMM yyyy")} className={cn(query.isFetching && "opacity-70 transition-opacity")}>
              <div role="row" className="grid grid-cols-7 border-b bg-muted/30">
                {WEEKDAYS.map((d) => (
                  <div key={d} role="columnheader" className="px-2 py-2 text-center text-xs font-semibold text-muted-foreground uppercase">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {days.map((day) => {
                  const k = format(day, "yyyy-MM-dd")
                  const list = byDay.get(k) ?? []
                  const inMonth = isSameMonth(day, month)
                  return (
                    <div
                      key={k}
                      role="gridcell"
                      aria-label={`${format(day, "d MMMM")}: ${list.length} events`}
                      className={cn(
                        "min-h-24 border-r border-b p-1.5 md:min-h-28 [&:nth-child(7n)]:border-r-0",
                        !inMonth && "bg-muted/25 text-muted-foreground",
                        isToday(day) && "bg-primary/5",
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span
                          className={cn(
                            "grid size-6 place-items-center rounded-full text-xs font-medium tabular",
                            isToday(day) && "bg-primary text-primary-foreground",
                          )}
                        >
                          {format(day, "d")}
                        </span>
                        {list.length > 0 && <span className="text-[10px] text-muted-foreground md:hidden">{list.length}</span>}
                      </div>
                      {query.isLoading ? (
                        inMonth && day.getDate() % 3 === 0 ? <Skeleton className="h-4 w-full" /> : null
                      ) : (
                        <div className="hidden space-y-1 md:block">
                          {list.slice(0, 2).map((e) => (
                            <EventLink key={e.id} e={e} compact />
                          ))}
                        </div>
                      )}
                      {list.length > 0 && (
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              className={cn(
                                "mt-1 flex w-full items-center gap-1 rounded px-1 text-left text-[11px] font-medium text-muted-foreground hover:bg-muted",
                                list.length <= 2 && "md:hidden",
                              )}
                            >
                              <span className="flex -space-x-0.5" aria-hidden>
                                {list.slice(0, 4).map((e) => (
                                  <span key={e.id} className={cn("size-2 rounded-full ring-1 ring-card", EVENT_TYPES[e.type].dot)} />
                                ))}
                              </span>
                              <span className="hidden md:inline">+{list.length - 2} more</span>
                              <span className="sr-only">Show {list.length} events on {format(day, "d MMMM")}</span>
                            </button>
                          </PopoverTrigger>
                          <PopoverContent className="w-80 space-y-2" align="start">
                            <p className="font-heading font-semibold">{format(day, "EEEE, d MMMM")}</p>
                            <div className="max-h-80 space-y-1.5 overflow-y-auto">
                              {list.map((e) => (
                                <EventLink key={e.id} e={e} />
                              ))}
                            </div>
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-sm">This month</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              {typeCounts.map(({ t, n }) => (
                <div key={t} className={cn("rounded-lg border px-3 py-2", EVENT_TYPES[t].pill)}>
                  <p className="font-heading text-xl font-bold tabular">{query.isLoading ? "–" : n}</p>
                  <p className="text-[11px] leading-tight">{EVENT_TYPES[t].label}</p>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-sm">Coming up</CardTitle>
            </CardHeader>
            <CardContent>
              {query.isLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }, (_, i) => (
                    <Skeleton key={i} className="h-10" />
                  ))}
                </div>
              ) : upcoming.length === 0 ? (
                <EmptyState
                  className="py-8"
                  icon={<CalendarDays />}
                  title="Nothing coming up"
                  description={scope === "watchlist" ? "Watch tenders to see their dates here." : "No events in this range."}
                />
              ) : (
                <ol className="space-y-3">
                  {upcoming.map((e) => (
                    <li key={e.id} className="flex gap-3">
                      <div className="w-11 shrink-0 rounded-lg border bg-card text-center">
                        <p className="text-[10px] text-muted-foreground uppercase">{format(new Date(e.at), "MMM")}</p>
                        <p className="font-heading text-lg leading-tight font-bold">{format(new Date(e.at), "d")}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <Link to={`/tenders/${e.tender_id}`} className="line-clamp-2 text-sm font-medium hover:text-primary">
                          {e.title}
                        </Link>
                        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className={cn("size-1.5 rounded-full", EVENT_TYPES[e.type].dot)} aria-hidden />
                          {EVENT_TYPES[e.type].label} · <span title={formatDateTime(e.at)}>{fromNow(e.at)}</span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              {scope === "watchlist" && (
                <Button asChild variant="link" size="sm" className="mt-2 px-0">
                  <Link to="/watchlist">
                    Manage watchlist <ExternalLink />
                  </Link>
                </Button>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </Guard>
  )
}

