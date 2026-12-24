import { useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Bot, Download, Globe, Monitor, ScrollText, Search, User, X } from "lucide-react"

import { toCsv, downloadText } from "@/components/admin/csv"
import { adminKeys, useDebounced } from "@/components/admin/hooks"
import { JsonDiff } from "@/components/admin/JsonDiff"
import type { AuditFacets } from "@/components/admin/types"
import { actionTone } from "@/components/admin/utils"
import { DataTable, PageControls, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { EmptyState, ErrorState } from "@/components/common/States"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { http } from "@/lib/api"
import { formatDateTime, fromNow } from "@/lib/format"
import type { AuditEntry, Page } from "@/lib/types"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 25

/** The change was made by the UI agent acting for the actor (X-Agent-Run on the request). */
function ViaAgent({ entry }: { entry: AuditEntry }) {
  if (entry.via !== "ui_agent") return null
  return (
    <Badge variant="outline" className="gap-1 border-primary/25 bg-primary/5 text-[10px] text-primary" title={entry.agent_run_id ?? undefined}>
      <Bot className="size-3" /> via UI agent{entry.agent_run_id ? ` · run ${entry.agent_run_id.slice(0, 8)}` : ""}
    </Badge>
  )
}

const startOfDay = (d: string) => (d ? new Date(`${d}T00:00:00`).toISOString() : undefined)
const endOfDay = (d: string) => (d ? new Date(`${d}T23:59:59.999`).toISOString() : undefined)

export default function AuditPage() {
  const [q, setQ] = useState("")
  const [action, setAction] = useState("all")
  const [entity, setEntity] = useState("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<AuditEntry | null>(null)
  const term = useDebounced(q)
  const facets = useQuery({ queryKey: [...adminKeys.audit, "facets"], queryFn: () => http.get<AuditFacets>("/admin/audit/facets"), staleTime: 60_000 })
  const params = {
    q: term || undefined,
    action: action === "all" ? undefined : action,
    entity_type: entity === "all" ? undefined : entity,
    from: startOfDay(from),
    to: endOfDay(to),
    page,
    page_size: PAGE_SIZE,
  }
  const list = useQuery({
    queryKey: [...adminKeys.audit, params],
    queryFn: () => http.get<Page<AuditEntry>>("/admin/audit", params),
    placeholderData: keepPreviousData,
  })
  const filtered = Boolean(term || action !== "all" || entity !== "all" || from || to)
  const set = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v)
    setPage(1)
  }

  const exportCsv = () => {
    const rows = list.data?.items ?? []
    const csv = toCsv(rows, [
      { header: "Time", value: (r) => r.at },
      { header: "Actor", value: (r) => r.actor_email ?? "system" },
      { header: "Action", value: (r) => r.action },
      { header: "Entity type", value: (r) => r.entity_type },
      { header: "Entity id", value: (r) => r.entity_id },
      { header: "Summary", value: (r) => r.summary },
      { header: "IP", value: (r) => r.ip },
      { header: "Via", value: (r) => r.via ?? "" },
      { header: "Agent run", value: (r) => r.agent_run_id ?? "" },
    ])
    downloadText(`audit-page-${page}-${new Date().toISOString().slice(0, 10)}.csv`, csv)
  }

  const columns: Column<AuditEntry>[] = [
    {
      key: "at",
      header: "When",
      className: "whitespace-nowrap",
      cell: (r) => (
        <div title={formatDateTime(r.at)}>
          <p className="text-sm">{fromNow(r.at)}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(r.at)}</p>
        </div>
      ),
    },
    {
      key: "actor",
      header: "Actor",
      cell: (r) => (
        <div className="flex flex-col items-start gap-1">
          <span className={cn("text-sm", !r.actor_email && "text-muted-foreground italic")}>{r.actor_email ?? "system"}</span>
          <ViaAgent entry={r} />
        </div>
      ),
    },
    {
      key: "action",
      header: "Action",
      cell: (r) => (
        <Badge variant="outline" className={cn("font-mono text-[11px]", actionTone(r.action))}>
          {r.action}
        </Badge>
      ),
    },
    {
      key: "entity",
      header: "Entity",
      cell: (r) => (
        <div className="min-w-0">
          <p className="text-sm capitalize">{r.entity_type.replace(/_/g, " ")}</p>
          {r.entity_id && <p className="max-w-40 truncate font-mono text-[11px] text-muted-foreground">{r.entity_id}</p>}
        </div>
      ),
    },
    { key: "summary", header: "Summary", cell: (r) => <p className="line-clamp-2 max-w-md text-sm">{r.summary}</p> },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Audit log"
        description="Every privileged change across the platform, with who did it and what changed."
        actions={
          <Button variant="outline" onClick={exportCsv} disabled={!list.data?.items.length}>
            <Download /> Export page (CSV)
          </Button>
        }
      />
      <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_200px_200px_auto_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search audit log" placeholder="Search summary, actor or entity…" className="h-9 pl-9" value={q} onChange={(e) => set(setQ)(e.target.value)} />
        </div>
        <Select value={action} onValueChange={set(setAction)}>
          <SelectTrigger className="w-full" aria-label="Filter by action">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All actions</SelectItem>
            {(facets.data?.actions ?? []).map((a) => (
              <SelectItem key={a} value={a} className="font-mono text-xs">
                {a}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={entity} onValueChange={set(setEntity)}>
          <SelectTrigger className="w-full" aria-label="Filter by entity type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All entities</SelectItem>
            {(facets.data?.entity_types ?? []).map((a) => (
              <SelectItem key={a} value={a} className="capitalize">
                {a.replace(/_/g, " ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input type="date" aria-label="From date" className="h-9" value={from} max={to || undefined} onChange={(e) => set(setFrom)(e.target.value)} />
        <Input type="date" aria-label="To date" className="h-9" value={to} min={from || undefined} onChange={(e) => set(setTo)(e.target.value)} />
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setQ("")
              setAction("all")
              setEntity("all")
              setFrom("")
              setTo("")
              setPage(1)
            }}
          >
            <X /> Clear
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={list.data?.items}
            rowKey={(r) => r.id}
            loading={list.isLoading}
            onRowClick={setOpen}
            empty={<EmptyState icon={<ScrollText />} title={filtered ? "No entries match these filters" : "No audit entries yet"} className="border-0" />}
          />
          {list.data && list.data.total > 0 && <PageControls page={page} pageSize={PAGE_SIZE} total={list.data.total} onPageChange={setPage} />}
        </>
      )}
      <Sheet open={Boolean(open)} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          {open && (
            <>
              <SheetHeader>
                <Badge variant="outline" className={cn("w-fit font-mono", actionTone(open.action))}>
                  {open.action}
                </Badge>
                <SheetTitle>{open.summary}</SheetTitle>
                <SheetDescription>{formatDateTime(open.at)}</SheetDescription>
              </SheetHeader>
              <div className="space-y-5 px-4 pb-6">
                <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
                  <div className="flex items-start gap-2">
                    <User className="mt-0.5 size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Actor</dt>
                      <dd className="truncate">{open.actor_email ?? "system"}</dd>
                      <ViaAgent entry={open} />
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <ScrollText className="mt-0.5 size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Entity</dt>
                      <dd className="truncate">
                        {open.entity_type}
                        {open.entity_id && <span className="block truncate font-mono text-xs text-muted-foreground">{open.entity_id}</span>}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Globe className="mt-0.5 size-4 text-muted-foreground" />
                    <div>
                      <dt className="text-xs text-muted-foreground">IP address</dt>
                      <dd className="font-mono text-xs">{open.ip ?? "—"}</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Monitor className="mt-0.5 size-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">User agent</dt>
                      <dd className="line-clamp-2 text-xs" title={open.user_agent ?? undefined}>
                        {open.user_agent ?? "—"}
                      </dd>
                    </div>
                  </div>
                </dl>
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Changes</h3>
                  {open.before || open.after ? (
                    <JsonDiff before={open.before} after={open.after} />
                  ) : (
                    <p className="text-sm text-muted-foreground">This event carries no before/after state.</p>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}
