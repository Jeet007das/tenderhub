// The buyer's tender register: status tabs with counts, search, and the actions each status
// allows (edit/publish/delete drafts, corrigendum or cancel for published tenders).
import { useEffect, useState } from "react"
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Ban,
  ClipboardList,
  Eye,
  FilePenLine,
  FilePlus2,
  FileUp,
  Gavel,
  MoreHorizontal,
  Pencil,
  Rocket,
  Search,
  Trash2,
} from "lucide-react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable, PageControls, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { EmptyState, ErrorState } from "@/components/common/States"
import { TenderStatusBadge, ToneBadge } from "@/components/common/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ControlledConfirm } from "@/components/wizard/ControlledConfirm"
import { CancelTenderDialog, CorrigendumDialog } from "@/components/wizard/TenderActionDialogs"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { deadlineLabel, formatDate, formatINR, TENDER_STATUS } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import type { Page, TenderCard, TenderDetail, TenderStatus } from "@/lib/types"

const TABS: { key: "all" | TenderStatus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "published", label: "Open" },
  { key: "closed", label: "Closed" },
  { key: "under_evaluation", label: "Evaluating" },
  { key: "awarded", label: "Awarded" },
  { key: "cancelled", label: "Cancelled" },
]
const PAGE_SIZE = 20
const DEADLINE_TONE = { danger: "danger", warning: "warning", ok: "success", muted: "neutral" } as const

export default function ManageTendersPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can } = useAuth()
  const { stateName } = useLabels()
  const status = (TABS.find((t) => t.key === params.get("status"))?.key ?? "all") as (typeof TABS)[number]["key"]
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1)
  const [q, setQ] = useState(params.get("q") ?? "")
  const corrigendumId = params.get("corrigendum")
  const [cancelling, setCancelling] = useState<TenderCard | null>(null)

  const update = (patch: Record<string, string | null>) =>
    setParams((p) => {
      const n = new URLSearchParams(p)
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") n.delete(k)
        else n.set(k, v)
      }
      return n
    })

  // Debounce the search box into the URL.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if ((params.get("q") ?? "") !== q) update({ q, page: null })
    }, 300)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const list = useQuery({
    queryKey: ["tenders", "mine", status, params.get("q") ?? "", page],
    queryFn: () =>
      http.get<Page<TenderCard>>("/tenders/mine", {
        status: status === "all" ? undefined : status,
        q: params.get("q") || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  })

  const counts = useQueries({
    queries: TABS.map((t) => ({
      queryKey: ["tenders", "mine", "count", t.key],
      queryFn: () => http.get<Page<TenderCard>>("/tenders/mine", { status: t.key === "all" ? undefined : t.key, page: 1, page_size: 1 }),
      staleTime: 30_000,
    })),
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ["tenders", "mine"] })

  const publish = async (t: TenderCard) => {
    try {
      const res = await http.post<{ tender: TenderDetail; warnings: { message: string }[] }>(`/tenders/${t.id}/publish`)
      toast.success("Tender published", {
        description: res.warnings?.length ? res.warnings.map((w) => w.message).join(" · ") : t.title,
      })
      await refresh()
    } catch (e) {
      if (e instanceof ApiError && e.code === "publish_validation") {
        const n = Array.isArray(e.details) ? e.details.length : 0
        toast.error("Not ready to publish", {
          description: `${n || "Some"} ${n === 1 ? "check fails" : "checks fail"}. Open the review step to fix them.`,
          action: { label: "Review", onClick: () => navigate(`/manage/tenders/${t.id}/edit?step=review`) },
        })
      } else toast.error(e instanceof ApiError ? e.message : "Couldn't publish")
    }
  }

  const remove = async (t: TenderCard) => {
    try {
      await http.del(`/tenders/${t.id}`)
      toast.success("Draft deleted")
      await refresh()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't delete the draft")
    }
  }

  const columns: Column<TenderCard>[] = [
    {
      key: "title",
      header: "Tender",
      cell: (t) => (
        <div className="min-w-0 max-w-[420px] space-y-0.5">
          <Link
            to={t.status === "draft" ? `/manage/tenders/${t.id}/edit` : `/tenders/${t.id}`}
            className="line-clamp-2 font-medium hover:text-primary hover:underline"
          >
            {t.title}
          </Link>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{t.reference_no || "No reference"}</span>
            {t.domain_name && ` · ${t.domain_name}`}
          </p>
        </div>
      ),
    },
    {
      key: "state",
      header: "Location",
      cell: (t) => (
        <span className="text-sm">
          {t.district ? `${t.district}, ` : ""}
          {t.state_name || stateName(t.state_code) || "—"}
        </span>
      ),
    },
    {
      key: "value",
      header: "Value",
      className: "text-right tabular",
      headerClassName: "text-right",
      cell: (t) => formatINR(t.estimated_value),
    },
    {
      key: "deadline",
      header: "Closes",
      cell: (t) => {
        if (!t.bid_submission_end) return <span className="text-muted-foreground">—</span>
        const d = deadlineLabel(t.bid_submission_end)
        return (
          <div className="space-y-0.5">
            <p className="text-sm tabular">{formatDate(t.bid_submission_end)}</p>
            {t.status === "published" && <ToneBadge tone={DEADLINE_TONE[d.tone]}>{d.text}</ToneBadge>}
          </div>
        )
      },
    },
    { key: "bids", header: "Bids", className: "text-right tabular", headerClassName: "text-right", cell: (t) => t.bid_count },
    { key: "status", header: "Status", cell: (t) => <TenderStatusBadge status={t.status} /> },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      className: "w-12",
      cell: (t) => (
        <RowActions
          tender={t}
          canPublish={can("tender.publish")}
          canDelete={can("tender.delete")}
          canEvaluate={can(["bid.evaluate", "bid.award"], { any: true })}
          onPublish={() => publish(t)}
          onDelete={() => remove(t)}
          onCorrigendum={() => update({ corrigendum: t.id })}
          onCancel={() => setCancelling(t)}
        />
      ),
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Procurement"
        title="My tenders"
        description="Draft, publish and manage your organisation's tenders."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/manage/import">
                <FileUp /> Import CSV
              </Link>
            </Button>
            <Button asChild className="shadow-md shadow-primary/20">
              <Link to="/manage/tenders/new">
                <FilePlus2 /> New tender
              </Link>
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={status} onValueChange={(v) => update({ status: v === "all" ? null : v, page: null })}>
          <TabsList className="h-auto flex-wrap">
            {TABS.map((t, i) => (
              <TabsTrigger key={t.key} value={t.key} className="gap-1.5">
                {t.label}
                <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground tabular">
                  {counts[i].data?.total ?? "·"}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <InputGroup className="lg:w-80">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search my tenders"
            name="q"
            placeholder="Search title or reference…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </InputGroup>
      </div>

      {list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={list.data?.items}
            rowKey={(t) => t.id}
            loading={list.isLoading}
            empty={
              <EmptyState
                icon={<ClipboardList />}
                title={status === "all" && !params.get("q") ? "No tenders yet" : `No ${status === "all" ? "" : TENDER_STATUS[status].label.toLowerCase()} tenders match`}
                description="Create a tender with the guided form. It checks the GFR rules as you go."
                action={
                  <Button asChild>
                    <Link to="/manage/tenders/new">
                      <FilePlus2 /> New tender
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
              onPageChange={(p) => update({ page: String(p) })}
              className="mt-4"
            />
          )}
        </>
      )}

      <CorrigendumDialog
        tenderId={corrigendumId}
        open={Boolean(corrigendumId)}
        onOpenChange={(o) => {
          if (!o) {
            update({ corrigendum: null })
            void refresh()
          }
        }}
      />
      <CancelTenderDialog
        tender={cancelling}
        open={Boolean(cancelling)}
        onOpenChange={(o) => {
          if (!o) setCancelling(null)
        }}
      />
    </>
  )
}

function RowActions({
  tender: t,
  canPublish,
  canDelete,
  canEvaluate,
  onPublish,
  onDelete,
  onCorrigendum,
  onCancel,
}: {
  tender: TenderCard
  canPublish: boolean
  canDelete: boolean
  canEvaluate: boolean
  onPublish: () => Promise<void>
  onDelete: () => Promise<void>
  onCorrigendum: () => void
  onCancel: () => void
}) {
  const [confirm, setConfirm] = useState<"publish" | "delete" | null>(null)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${t.title}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {t.status === "draft" ? (
            <>
              <DropdownMenuItem asChild>
                <Link to={`/manage/tenders/${t.id}/edit`}>
                  <Pencil /> Edit draft
                </Link>
              </DropdownMenuItem>
              {canPublish && (
                <DropdownMenuItem onSelect={() => setConfirm("publish")}>
                  <Rocket /> Publish
                </DropdownMenuItem>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setConfirm("delete")}>
                    <Trash2 /> Delete draft
                  </DropdownMenuItem>
                </>
              )}
            </>
          ) : (
            <>
              <DropdownMenuItem asChild>
                <Link to={`/tenders/${t.id}`}>
                  <Eye /> View tender
                </Link>
              </DropdownMenuItem>
              {(t.status === "closed" || t.status === "under_evaluation" || t.status === "awarded") && canEvaluate && (
                <DropdownMenuItem asChild>
                  <Link to={`/evaluation/${t.id}`}>
                    <Gavel /> Evaluation workspace
                  </Link>
                </DropdownMenuItem>
              )}
              {t.status === "published" && canPublish && (
                <>
                  <DropdownMenuItem onSelect={onCorrigendum}>
                    <FilePenLine /> Issue corrigendum
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={onCancel}>
                    <Ban /> Cancel tender
                  </DropdownMenuItem>
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ControlledConfirm
        open={confirm === "publish"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Publish this tender?"
        description="The server runs the GFR checks. If anything fails you can fix it in the review step."
        confirmLabel="Publish"
        onConfirm={onPublish}
      />
      <ControlledConfirm
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this draft?"
        description={`“${t.title}” and its BOQ are deleted. This can't be undone.`}
        confirmLabel="Delete draft"
        destructive
        onConfirm={onDelete}
      />
    </>
  )
}
