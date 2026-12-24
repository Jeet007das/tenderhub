// Admin view of the UI agent: today's numbers, the verified tab sessions (end one), every run (open one for its
// step timeline, cancel it) and blocking a user from the agent. Super admins only (ai.ui_agent + ui_agent feature).
import { useState } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Activity,
  Ban,
  Bot,
  Brain,
  CircleAlert,
  CircleDollarSign,
  CircleHelp,
  ListChecks,
  MousePointerClick,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  UserX,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { DataTable, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { ToneBadge } from "@/components/common/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ApiError, http } from "@/lib/api"
import { formatDateTime, formatNumber, fromNow } from "@/lib/format"
import type { AgentAdminSummary, AgentRunOut, AgentRunStatus, AgentSessionRow, AgentStepOut } from "@/lib/types"
import { cn } from "@/lib/utils"

const REFRESH_MS = 10_000

const keys = {
  summary: ["admin", "agent", "summary"] as const,
  sessions: ["admin", "agent", "sessions"] as const,
  runs: (status: string) => ["admin", "agent", "runs", status] as const,
  run: (id: string) => ["admin", "agent", "run", id] as const,
}

const STATUS: Record<AgentRunStatus, { label: string; tone: "info" | "warning" | "success" | "danger" | "neutral" }> = {
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "warning" },
  success: { label: "Done", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  blocked: { label: "Blocked", tone: "danger" },
}

const STEP_ICON: Record<AgentStepOut["kind"], LucideIcon> = {
  thinking: Brain,
  plan: ListChecks,
  action: MousePointerClick,
  data: Activity,
  check: ShieldCheck,
  question: CircleHelp,
  approval: ShieldAlert,
  answer: Bot,
  error: CircleAlert,
  info: Activity,
}

const usd = (n: number | null | undefined) => `$${(n ?? 0).toFixed(4)}`
const short = (id: string | null | undefined) => (id ? id.slice(0, 8) : "—")

function RunStatus({ status }: { status: AgentRunStatus }) {
  const meta = STATUS[status] ?? { label: status, tone: "neutral" as const }
  return <ToneBadge tone={meta.tone}>{meta.label}</ToneBadge>
}

function errorMessage(e: unknown) {
  return e instanceof ApiError ? e.message : "Something went wrong. Try again."
}

function BlockControls({ userId, email }: { userId: string; email: string }) {
  const qc = useQueryClient()
  const [reason, setReason] = useState("")
  const block = useMutation({
    mutationFn: (blocked: boolean) => http.put<{ user_id: string; blocked: boolean }>(`/ai/agent/admin/blocks/${userId}`, { blocked, reason: reason.trim() || undefined }),
    onSuccess: (r) => {
      toast.success(r.blocked ? `${email} can no longer use the agent` : `${email} can use the agent again`)
      setReason("")
      void qc.invalidateQueries({ queryKey: ["admin", "agent"] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium">Agent access for {email}</p>
      <Input aria-label="Reason for blocking" placeholder="Reason (optional, shown in the audit log)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="destructive" disabled={block.isPending}>
              <UserX /> Block user
            </Button>
          }
          title={`Block ${email} from the UI agent?`}
          description="Their active runs stop and they can't start new ones. The plain assistant still works for them."
          confirmLabel="Block"
          destructive
          onConfirm={() => block.mutateAsync(true)}
        />
        <Button size="sm" variant="outline" disabled={block.isPending} onClick={() => block.mutate(false)}>
          <ShieldCheck /> Unblock
        </Button>
      </div>
    </div>
  )
}

function StepTimeline({ steps }: { steps: AgentStepOut[] }) {
  if (!steps.length) return <p className="text-sm text-muted-foreground">No steps recorded.</p>
  return (
    <ol className="relative space-y-3 border-l pl-4">
      {steps.map((s) => {
        const Icon = STEP_ICON[s.kind] ?? Activity
        const detail = Object.keys(s.detail ?? {}).length ? JSON.stringify(s.detail, null, 1) : ""
        return (
          <li key={s.seq} className="relative">
            <span
              className={cn(
                "absolute top-0.5 -left-[25px] grid size-4 place-items-center rounded-full border bg-background",
                s.ok === false ? "text-destructive" : s.ok ? "text-success" : "text-muted-foreground",
              )}
            >
              <Icon className="size-2.5" />
            </span>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <p className="text-sm font-medium">{s.label}</p>
              <span className="font-mono text-[11px] text-muted-foreground">
                {s.kind}
                {s.name && s.name !== s.kind ? ` · ${s.name}` : ""}
              </span>
              {s.duration_ms != null && <span className="text-[11px] text-muted-foreground tabular">{(s.duration_ms / 1000).toFixed(1)}s</span>}
              <span className="ml-auto text-[11px] text-muted-foreground">{formatDateTime(s.at)}</span>
            </div>
            {detail && (
              <pre className="mt-1 max-h-40 overflow-auto rounded bg-muted/60 p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap break-all">{detail}</pre>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function RunSheet({ runId, onClose }: { runId: string | null; onClose: () => void }) {
  const qc = useQueryClient()
  const run = useQuery({
    queryKey: keys.run(runId ?? ""),
    queryFn: () => http.get<AgentRunOut>(`/ai/agent/admin/runs/${runId}`),
    enabled: Boolean(runId),
  })
  const cancel = useMutation({
    mutationFn: () => http.post<AgentRunOut>(`/ai/agent/admin/runs/${runId}/cancel`),
    onSuccess: () => {
      toast.success("Run cancelled")
      void qc.invalidateQueries({ queryKey: ["admin", "agent"] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const r = run.data
  const live = r?.status === "running" || r?.status === "waiting"
  return (
    <Sheet open={Boolean(runId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Agent run {short(runId)}</SheetTitle>
          <SheetDescription>{r ? `${r.user_email} · ${formatDateTime(r.started_at)}` : "Loading…"}</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-4 pb-6">
          {run.isError ? (
            <ErrorState error={run.error} onRetry={() => run.refetch()} />
          ) : !r ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <RunStatus status={r.status} />
                {r.error_code && <span className="font-mono text-xs text-destructive">{r.error_code}</span>}
                {live && (
                  <ConfirmDialog
                    trigger={
                      <Button size="sm" variant="outline" className="ml-auto" disabled={cancel.isPending}>
                        <Square /> Cancel run
                      </Button>
                    }
                    title="Cancel this run?"
                    description="The agent stops at once. Changes it already saved stay saved."
                    confirmLabel="Cancel run"
                    destructive
                    onConfirm={() => cancel.mutateAsync()}
                  />
                )}
              </div>
              <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Request</dt>
                  <dd className="whitespace-pre-wrap">{r.message}</dd>
                </div>
                {r.answer && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Answer</dt>
                    <dd className="line-clamp-6 whitespace-pre-wrap">{r.answer}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-muted-foreground">Cost</dt>
                  <dd className="tabular">
                    {usd(r.cost?.usd)} · {formatNumber(r.cost?.input_tokens ?? 0)} in / {formatNumber(r.cost?.output_tokens ?? 0)} out
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Models</dt>
                  <dd className="truncate text-xs">
                    {Object.entries(r.models ?? {})
                      .map(([role, model]) => `${role}: ${model}`)
                      .join(" · ") || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Chat</dt>
                  <dd className="font-mono text-xs">{short(r.chat_id)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Tab · session</dt>
                  <dd className="font-mono text-xs">
                    {short(r.tab_id)} · {short(r.session_id)}
                  </dd>
                </div>
              </dl>
              {r.plan && (
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Plan</h3>
                  <p className="mb-2 text-sm text-muted-foreground">{r.plan.summary}</p>
                  <ol className="space-y-1 text-sm">
                    {r.plan.steps.map((s) => (
                      <li key={s.id} className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-muted-foreground">{s.id}</span>
                        <span className="flex-1">{s.label}</span>
                        {s.risk !== "low" && <ToneBadge tone={s.risk === "blocked" ? "danger" : "warning"}>{s.risk}</ToneBadge>}
                        <span className="text-xs text-muted-foreground">{s.status}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <div>
                <h3 className="mb-3 text-sm font-semibold">Timeline</h3>
                <StepTimeline steps={r.steps ?? []} />
              </div>
              <BlockControls userId={r.user_id} email={r.user_email} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

export default function AgentSessionsPage() {
  const qc = useQueryClient()
  const [status, setStatus] = useState("all")
  const [openRun, setOpenRun] = useState<string | null>(null)
  const summary = useQuery({
    queryKey: keys.summary,
    queryFn: () => http.get<AgentAdminSummary>("/ai/agent/admin/summary"),
    refetchInterval: REFRESH_MS,
  })
  const sessions = useQuery({
    queryKey: keys.sessions,
    queryFn: () => http.get<AgentSessionRow[]>("/ai/agent/admin/sessions", { active: true }),
    refetchInterval: REFRESH_MS,
  })
  const runs = useQuery({
    queryKey: keys.runs(status),
    queryFn: () => http.get<AgentRunOut[]>("/ai/agent/admin/runs", { status: status === "all" ? undefined : status, limit: 100 }),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  })
  const end = useMutation({
    mutationFn: (id: string) => http.post<AgentSessionRow>(`/ai/agent/admin/sessions/${id}/end`),
    onSuccess: () => {
      toast.success("Session ended. Its runs were cancelled.")
      void qc.invalidateQueries({ queryKey: ["admin", "agent"] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const s = summary.data

  const sessionColumns: Column<AgentSessionRow>[] = [
    {
      key: "user",
      header: "User",
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate text-sm">{r.user_email}</p>
          <p className="max-w-56 truncate text-[11px] text-muted-foreground" title={r.user_agent ?? undefined}>
            {r.user_agent ?? "—"}
          </p>
        </div>
      ),
    },
    { key: "tab", header: "Tab", cell: (r) => <span className="font-mono text-xs">{short(r.tab_id)}</span> },
    {
      key: "verified",
      header: "Verified",
      className: "whitespace-nowrap",
      cell: (r) => (r.verified_at ? <span className="text-sm">{fromNow(r.verified_at)}</span> : <ToneBadge tone="warning">Not verified</ToneBadge>),
    },
    { key: "seen", header: "Last seen", className: "whitespace-nowrap", cell: (r) => <span className="text-sm">{fromNow(r.last_seen_at)}</span> },
    { key: "runs", header: "Runs", cell: (r) => <span className="tabular">{formatNumber(r.runs)}</span> },
    { key: "cost", header: "Cost", cell: (r) => <span className="tabular">{usd(r.cost_usd)}</span> },
    {
      key: "end",
      header: "",
      className: "text-right",
      cell: (r) => (
        <span onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog
            trigger={
              <Button size="xs" variant="outline" disabled={end.isPending} aria-label={`End session of ${r.user_email}`}>
                <Power /> End
              </Button>
            }
            title="End this agent session?"
            description={`${r.user_email}'s tab has to pass the browser check again, and any run in it stops.`}
            confirmLabel="End session"
            destructive
            onConfirm={() => end.mutateAsync(r.id)}
          />
        </span>
      ),
    },
  ]

  const runColumns: Column<AgentRunOut>[] = [
    {
      key: "at",
      header: "Started",
      className: "whitespace-nowrap",
      cell: (r) => (
        <div title={formatDateTime(r.started_at)}>
          <p className="text-sm">{fromNow(r.started_at)}</p>
          <p className="font-mono text-[11px] text-muted-foreground">{short(r.id)}</p>
        </div>
      ),
    },
    { key: "user", header: "User", cell: (r) => <span className="text-sm">{r.user_email}</span> },
    { key: "message", header: "Request", cell: (r) => <p className="line-clamp-2 max-w-md text-sm">{r.message}</p> },
    { key: "status", header: "Status", cell: (r) => <RunStatus status={r.status} /> },
    { key: "cost", header: "Cost", cell: (r) => <span className="tabular">{usd(r.cost?.usd)}</span> },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Agent sessions"
        description="Who is using the UI agent, what each run did, and what it cost. Refreshes every 10 seconds."
        actions={
          <Button variant="outline" onClick={() => void qc.invalidateQueries({ queryKey: ["admin", "agent"] })}>
            <RefreshCw /> Refresh
          </Button>
        }
      />
      {summary.isError && !s ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} className="mb-6" />
      ) : (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard label="Active sessions" value={formatNumber(s?.active_sessions ?? 0)} loading={summary.isLoading} icon={<Bot />} />
          <StatCard label="Runs today" value={formatNumber(s?.runs_today ?? 0)} loading={summary.isLoading} icon={<Activity />} tone="info" />
          <StatCard label="Cost today" value={usd(s?.cost_today_usd)} loading={summary.isLoading} icon={<CircleDollarSign />} tone="saffron" />
          <StatCard label="Failures today" value={formatNumber(s?.failures_today ?? 0)} loading={summary.isLoading} icon={<CircleAlert />} tone="danger" />
          <StatCard label="Blocked users" value={formatNumber(s?.blocked_users ?? 0)} loading={summary.isLoading} icon={<Ban />} tone="danger" />
        </div>
      )}
      <Tabs defaultValue="runs">
        <TabsList>
          <TabsTrigger value="runs">Runs</TabsTrigger>
          <TabsTrigger value="sessions">Active sessions{sessions.data ? ` (${sessions.data.length})` : ""}</TabsTrigger>
        </TabsList>
        <TabsContent value="runs" className="space-y-3">
          <div className="flex justify-end">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-44" aria-label="Filter runs by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {(Object.keys(STATUS) as AgentRunStatus[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {STATUS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {runs.isError ? (
            <ErrorState error={runs.error} onRetry={() => runs.refetch()} />
          ) : (
            <DataTable
              columns={runColumns}
              rows={runs.data}
              rowKey={(r) => r.id}
              loading={runs.isLoading}
              onRowClick={(r) => setOpenRun(r.id)}
              empty={<EmptyState icon={<Bot />} title={status === "all" ? "No agent runs yet" : "No runs with this status"} className="border-0" />}
            />
          )}
        </TabsContent>
        <TabsContent value="sessions">
          {sessions.isError ? (
            <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />
          ) : (
            <DataTable
              columns={sessionColumns}
              rows={sessions.data}
              rowKey={(r) => r.id}
              loading={sessions.isLoading}
              empty={<EmptyState icon={<Bot />} title="No active agent sessions" className="border-0" />}
            />
          )}
        </TabsContent>
      </Tabs>
      <RunSheet runId={openRun} onClose={() => setOpenRun(null)} />
    </>
  )
}
