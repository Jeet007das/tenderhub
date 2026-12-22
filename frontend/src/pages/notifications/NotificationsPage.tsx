import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isThisWeek, isToday, isYesterday } from "date-fns"
import {
  Award,
  Bell,
  BellRing,
  CalendarClock,
  CheckCheck,
  FilePenLine,
  Gavel,
  Hand,
  MessageCircleQuestion,
  SearchCheck,
  Send,
  Undo2,
  XCircle,
  type LucideIcon,
} from "lucide-react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { toast } from "sonner"

import { PageControls } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState, EmptyState, LoadingGrid } from "@/components/common/States"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ApiError, http } from "@/lib/api"
import { formatDate, formatDateTime, fromNow } from "@/lib/format"
import { useUnreadCount } from "@/lib/queries"
import type { AppNotification, Page } from "@/lib/types"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 20

const TYPE_META: Record<string, { icon: LucideIcon; tone: string }> = {
  deadline_reminder: { icon: CalendarClock, tone: "bg-destructive/10 text-destructive" },
  saved_search_match: { icon: SearchCheck, tone: "bg-primary/10 text-primary" },
  corrigendum: { icon: FilePenLine, tone: "bg-info/12 text-info" },
  clarification_answered: { icon: MessageCircleQuestion, tone: "bg-info/12 text-info" },
  clarification_asked: { icon: MessageCircleQuestion, tone: "bg-warning/15 text-warning-foreground dark:text-warning" },
  clarification_published: { icon: MessageCircleQuestion, tone: "bg-info/12 text-info" },
  bid_received: { icon: Send, tone: "bg-primary/10 text-primary" },
  bid_submitted: { icon: Send, tone: "bg-primary/10 text-primary" },
  bid_withdrawn: { icon: Undo2, tone: "bg-muted text-muted-foreground" },
  bid_evaluated: { icon: Gavel, tone: "bg-info/12 text-info" },
  tender_awarded: { icon: Award, tone: "bg-success/12 text-success" },
  tender_closed: { icon: Gavel, tone: "bg-warning/15 text-warning-foreground dark:text-warning" },
  tender_cancelled: { icon: XCircle, tone: "bg-destructive/10 text-destructive" },
  welcome: { icon: Hand, tone: "bg-saffron/20 text-saffron-foreground dark:text-saffron" },
}
const FALLBACK = { icon: Bell, tone: "bg-muted text-muted-foreground" }

function dayGroup(iso: string): string {
  const d = new Date(iso)
  if (isToday(d)) return "Today"
  if (isYesterday(d)) return "Yesterday"
  if (isThisWeek(d, { weekStartsOn: 1 })) return "Earlier this week"
  return formatDate(d, "MMMM yyyy")
}

export default function NotificationsPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const unreadOnly = params.get("filter") === "unread"
  const page = Math.max(1, Number(params.get("page")) || 1)
  const key = ["notifications", "list", { unreadOnly, page }]

  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      http.get<Page<AppNotification>>("/notifications", { unread_only: unreadOnly || undefined, page, page_size: PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
  })
  const unread = useUnreadCount()

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["notifications"] })
  const markRead = useMutation({
    mutationFn: (id: string) => http.post(`/notifications/${id}/read`),
    onMutate: (id) => {
      queryClient.setQueryData<Page<AppNotification>>(key, (old) =>
        old ? { ...old, items: old.items.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)) } : old,
      )
    },
    onSettled: refresh,
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't mark as read"),
  })
  const markAll = useMutation({
    mutationFn: () => http.post("/notifications/read-all"),
    onSuccess: () => toast.success("All caught up"),
    onSettled: refresh,
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't mark all as read"),
  })

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }
  const open = (n: AppNotification) => {
    if (!n.read_at) markRead.mutate(n.id)
    if (n.link) navigate(n.link)
  }

  const items = query.data?.items ?? []
  const groups: { label: string; items: AppNotification[] }[] = []
  for (const n of items) {
    const label = dayGroup(n.created_at)
    const last = groups[groups.length - 1]
    if (last?.label === label) last.items.push(n)
    else groups.push({ label, items: [n] })
  }
  const unreadCount = unread.data?.count ?? 0

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Inbox"
        title="Notifications"
        description={unreadCount ? `You have ${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}.` : "You're all caught up."}
        actions={
          <>
            <ToggleGroup type="single" variant="outline" value={unreadOnly ? "unread" : "all"} onValueChange={(v) => v && set({ filter: v === "unread" ? "unread" : null, page: null })} aria-label="Filter notifications">
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              <ToggleGroupItem value="unread">
                Unread{unreadCount > 0 && <span className="ml-1 rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground tabular">{unreadCount}</span>}
              </ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={() => markAll.mutate()} disabled={markAll.isPending || unreadCount === 0}>
              <CheckCheck /> Mark all read
            </Button>
            <Button variant="ghost" asChild>
              <Link to="/profile?tab=notifications">
                <BellRing /> Preferences
              </Link>
            </Button>
          </>
        }
      />
      {query.isLoading ? (
        <LoadingGrid rows={5} className="[&>*]:h-20" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell />}
          title={unreadOnly ? "No unread notifications" : "No notifications yet"}
          description="Deadline reminders, saved-search matches, clarifications and bid updates show up here."
          action={
            unreadOnly ? (
              <Button variant="outline" onClick={() => set({ filter: null })}>
                Show all
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className={cn("space-y-6", query.isFetching && "opacity-80")}>
          {groups.map((g) => (
            <section key={g.label} aria-label={g.label} className="space-y-2">
              <h2 className="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{g.label}</h2>
              <Card className="gap-0 divide-y py-0">
                {g.items.map((n) => {
                  const meta = TYPE_META[n.type] ?? FALLBACK
                  const Icon = meta.icon
                  const isUnread = !n.read_at
                  return (
                    <div key={n.id} className={cn("group relative flex gap-3 px-4 py-3.5 transition-colors hover:bg-muted/40", isUnread && "bg-primary/[0.03]")}>
                      {isUnread && <span className="absolute top-0 bottom-0 left-0 w-0.5 bg-primary" aria-hidden />}
                      <div className={cn("grid size-9 shrink-0 place-items-center rounded-full", meta.tone)}>
                        <Icon className="size-4" aria-hidden />
                      </div>
                      <button type="button" onClick={() => open(n)} className="min-w-0 flex-1 text-left focus-visible:outline-none" aria-label={`${n.title}${isUnread ? " (unread)" : ""}`}>
                        <p className={cn("text-sm", isUnread ? "font-semibold" : "font-medium")}>{n.title}</p>
                        {n.body && <p className="line-clamp-2 text-sm text-muted-foreground">{n.body}</p>}
                        <p className="mt-1 text-xs text-muted-foreground" title={formatDateTime(n.created_at)}>
                          {fromNow(n.created_at)}
                          {n.link && <span className="ml-2 text-primary opacity-0 transition group-hover:opacity-100">Open →</span>}
                        </p>
                      </button>
                      {isUnread && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Mark "${n.title}" as read`} onClick={() => markRead.mutate(n.id)}>
                              <CheckCheck />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Mark as read</TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  )
                })}
              </Card>
            </section>
          ))}
          <PageControls page={page} pageSize={PAGE_SIZE} total={query.data?.total ?? 0} onPageChange={(p) => set({ page: p > 1 ? String(p) : null })} />
        </div>
      )}
    </div>
  )
}
