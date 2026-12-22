import { useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Building2, Landmark, Plus, Search, Store, X } from "lucide-react"

import { adminKeys, useDebounced } from "@/components/admin/hooks"
import { OrgSheet } from "@/components/admin/OrgSheet"
import { DataTable, PageControls, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ErrorState } from "@/components/common/States"
import { ToneBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { http } from "@/lib/api"
import { formatNumber } from "@/lib/format"
import { useLabels, useStates } from "@/lib/queries"
import type { Organization, Page } from "@/lib/types"

const PAGE_SIZE = 20
const TYPE_TONE = { buyer: "info", vendor: "brand", platform: "warning" } as const

function useTypeTotal(type: string) {
  return useQuery({
    queryKey: [...adminKeys.orgs, "count", type],
    queryFn: () => http.get<Page<Organization>>("/admin/organizations", { type, page_size: 1 }),
    select: (d) => d.total,
    staleTime: 30_000,
  })
}

export default function OrganizationsPage() {
  const [q, setQ] = useState("")
  const [type, setType] = useState("all")
  const [state, setState] = useState("all")
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Organization | null | undefined>(undefined)
  const term = useDebounced(q)
  const states = useStates()
  const { stateName, domainName } = useLabels()
  const params = {
    q: term || undefined,
    type: type === "all" ? undefined : type,
    state_code: state === "all" ? undefined : state,
    page,
    page_size: PAGE_SIZE,
  }
  const list = useQuery({
    queryKey: [...adminKeys.orgs, params],
    queryFn: () => http.get<Page<Organization>>("/admin/organizations", params),
    placeholderData: keepPreviousData,
  })
  const buyers = useTypeTotal("buyer")
  const vendors = useTypeTotal("vendor")
  const reset = (fn: () => void) => {
    fn()
    setPage(1)
  }

  const columns: Column<Organization>[] = [
    {
      key: "name",
      header: "Organisation",
      cell: (o) => (
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            {o.type === "buyer" ? <Landmark className="size-4" /> : o.type === "vendor" ? <Store className="size-4" /> : <Building2 className="size-4" />}
          </div>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate font-medium">
              {o.name}
              {o.is_demo && <Badge variant="outline" className="text-[10px]">Demo</Badge>}
            </p>
            <p className="truncate font-mono text-xs text-muted-foreground">{o.gstin ?? "No GSTIN"}</p>
          </div>
        </div>
      ),
    },
    { key: "type", header: "Type", cell: (o) => <ToneBadge tone={TYPE_TONE[o.type]} className="capitalize">{o.type}</ToneBadge> },
    {
      key: "state",
      header: "State",
      cell: (o) => (
        <div className="text-sm">
          <p>{o.state_code ? stateName(o.state_code) : "—"}</p>
          {o.city && <p className="text-xs text-muted-foreground">{o.city}</p>}
        </div>
      ),
    },
    {
      key: "domains",
      header: "Domains",
      cell: (o) => (
        <div className="flex max-w-64 flex-wrap gap-1">
          {o.domains.slice(0, 2).map((d) => (
            <Badge key={d} variant="secondary" className="font-normal">
              {domainName(d)}
            </Badge>
          ))}
          {o.domains.length > 2 && <Badge variant="outline">+{o.domains.length - 2}</Badge>}
          {o.domains.length === 0 && <span className="text-muted-foreground">—</span>}
        </div>
      ),
    },
    {
      key: "flags",
      header: "Flags",
      cell: (o) => (
        <div className="flex gap-1">
          {o.msme && <ToneBadge tone="success">MSME</ToneBadge>}
          {o.startup && <ToneBadge tone="info">Startup</ToneBadge>}
          {!o.msme && !o.startup && <span className="text-muted-foreground">—</span>}
        </div>
      ),
    },
    {
      key: "turnover",
      header: "Turnover",
      headerClassName: "text-right",
      className: "text-right tabular",
      cell: (o) => (o.turnover_cr != null ? `₹${formatNumber(o.turnover_cr)} Cr` : "—"),
    },
    { key: "members", header: "Members", headerClassName: "text-right", className: "text-right tabular", cell: (o) => formatNumber(o.member_count) },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Organisations"
        description="Government buyers and vendor companies on the platform, with their registration and capability details."
        actions={
          <Button onClick={() => setEditing(null)}>
            <Plus /> New organisation
          </Button>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="All organisations" value={formatNumber(list.data?.total)} loading={list.isLoading} icon={<Building2 />} hint={type !== "all" || state !== "all" || term ? "Matching filters" : undefined} />
        <StatCard label="Buyers" value={formatNumber(buyers.data)} loading={buyers.isLoading} icon={<Landmark />} tone="info" />
        <StatCard label="Vendors" value={formatNumber(vendors.data)} loading={vendors.isLoading} icon={<Store />} tone="saffron" />
      </div>
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search organisations" placeholder="Search name, GSTIN or PAN…" className="h-9 pl-9" value={q} onChange={(e) => reset(() => setQ(e.target.value))} />
        </div>
        <Select value={type} onValueChange={(v) => reset(() => setType(v))}>
          <SelectTrigger className="w-full md:w-44" aria-label="Filter by type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="buyer">Buyers</SelectItem>
            <SelectItem value="vendor">Vendors</SelectItem>
            <SelectItem value="platform">Platform</SelectItem>
          </SelectContent>
        </Select>
        <Select value={state} onValueChange={(v) => reset(() => setState(v))}>
          <SelectTrigger className="w-full md:w-56" aria-label="Filter by state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All states</SelectItem>
            {(states.data ?? []).map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(term || type !== "all" || state !== "all") && (
          <Button
            variant="ghost"
            onClick={() =>
              reset(() => {
                setQ("")
                setType("all")
                setState("all")
              })
            }
          >
            <X /> Clear
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <>
          <DataTable columns={columns} rows={list.data?.items} rowKey={(o) => o.id} loading={list.isLoading} onRowClick={setEditing} />
          {list.data && list.data.total > 0 && <PageControls page={page} pageSize={PAGE_SIZE} total={list.data.total} onPageChange={setPage} />}
        </>
      )}
      <OrgSheet org={editing} onClose={() => setEditing(undefined)} />
    </>
  )
}
