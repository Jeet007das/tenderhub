import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Download, LayoutGrid, List, SearchX, SlidersHorizontal, Sparkles, X } from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { useAgentView } from "@/agent/registry"
import { PageControls } from "@/components/common/DataTable"
import { ErrorState, EmptyState } from "@/components/common/States"
import { FilterSidebar } from "@/components/tenders/FilterSidebar"
import { SaveSearchDialog } from "@/components/tenders/SaveSearchDialog"
import { SearchBar } from "@/components/tenders/SearchBar"
import { TenderGridCard, TenderGridSkeleton, TenderListRow, type TenderLike } from "@/components/tenders/TenderCard"
import {
  LIST_KEYS,
  SORTS,
  VALUE_BANDS,
  activeFilterCount,
  bandFor,
  parseFilters,
  toQuery,
  type SortKey,
  type TenderFilters,
} from "@/components/tenders/filters"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ApiError, api, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDate, formatNumber } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import type { SearchResponse, TenderCard } from "@/lib/types"

const PAGE_SIZE = 24

/** Removable chips for every active filter. */
function ActiveChips({ filters, onChange }: { filters: TenderFilters; onChange: (patch: Partial<TenderFilters>) => void }) {
  const { stateName, domainName, enumLabel } = useLabels()
  const chips: { key: string; label: string; remove: () => void }[] = []
  const labelFor = (k: (typeof LIST_KEYS)[number], v: string) =>
    k === "states"
      ? stateName(v)
      : k === "domains"
        ? domainName(v)
        : k === "tender_types"
          ? enumLabel("tender_types", v)
          : k === "procurement_categories"
            ? enumLabel("procurement_categories", v)
            : k === "statuses"
              ? enumLabel("tender_statuses", v) || v
              : v
  for (const k of LIST_KEYS) {
    for (const v of filters[k]) {
      chips.push({ key: `${k}:${v}`, label: labelFor(k, v), remove: () => onChange({ [k]: filters[k].filter((x) => x !== v) }) })
    }
  }
  if (filters.min_value !== null || filters.max_value !== null) {
    const band = VALUE_BANDS.find((b) => b.key === bandFor(filters.min_value, filters.max_value))
    chips.push({ key: "value", label: band?.label ?? "Custom value range", remove: () => onChange({ min_value: null, max_value: null }) })
  }
  if (filters.closing_from || filters.closing_to) {
    chips.push({
      key: "closing",
      label: `Closing ${filters.closing_from ? formatDate(filters.closing_from) : "…"} – ${filters.closing_to ? formatDate(filters.closing_to) : "…"}`,
      remove: () => onChange({ closing_from: null, closing_to: null }),
    })
  }
  if (filters.emd_exempt) chips.push({ key: "emd", label: "EMD exemption", remove: () => onChange({ emd_exempt: false }) })
  if (filters.mse_preference) chips.push({ key: "mse", label: "MSE preference", remove: () => onChange({ mse_preference: false }) })
  if (!chips.length) return null
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Active filters">
      {chips.map((c) => (
        <Badge key={c.key} variant="secondary" className="h-6 gap-1 pr-1 pl-2.5 font-normal">
          {c.label}
          <button type="button" onClick={c.remove} aria-label={`Remove filter ${c.label}`} className="grid size-4 place-items-center rounded-full hover:bg-foreground/10">
            <X className="size-3" />
          </button>
        </Badge>
      ))}
    </div>
  )
}

export default function ExplorePage() {
  const [params, setParams] = useSearchParams()
  const { can, feature } = useAuth()
  const filters = useMemo(() => parseFilters(params), [params])
  const view = params.get("view") === "list" ? "list" : "grid"
  const smartAvailable = feature("smart_search") && can("tender.view")
  const smart = smartAvailable && params.get("smart") === "1" && filters.q.length > 0
  const smartToggle = smartAvailable && params.get("smart") === "1"
  const [exporting, setExporting] = useState(false)
  const query = toQuery(filters, PAGE_SIZE)

  const update = (patch: Partial<TenderFilters> & { view?: string; smart?: string | null }, resetPage = true) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0)) next.delete(k)
      else if (Array.isArray(v)) next.set(k, v.join(","))
      else next.set(k, String(v))
    }
    if (resetPage && !("page" in patch)) next.delete("page")
    if (next.get("sort") === "relevance") next.delete("sort")
    if (next.get("page") === "1") next.delete("page")
    setParams(next)
  }
  const reset = () => {
    const next = new URLSearchParams()
    if (filters.q) next.set("q", filters.q)
    if (view === "list") next.set("view", "list")
    if (smartToggle) next.set("smart", "1")
    setParams(next)
  }

  const search = useQuery({
    queryKey: ["tenders", "search", query],
    queryFn: ({ signal }) => http.get<SearchResponse>("/tenders/search", query, signal),
    placeholderData: keepPreviousData,
    enabled: !smart,
  })
  const ai = useQuery({
    queryKey: ["ai", "search", filters.q],
    queryFn: ({ signal }) => http.get<{ items: (TenderCard & { score: number })[] }>("/ai/search", { q: filters.q, limit: 24 }, signal),
    enabled: smart,
    staleTime: 60_000,
  })
  const active = smart ? ai : search
  const items: TenderLike[] = (smart ? ai.data?.items : search.data?.items) ?? []
  const total = smart ? items.length : (search.data?.total ?? 0)
  const facetCount = activeFilterCount(filters)

  // What the UI agent reads here: the result count and the first results (no search text, only what's shown).
  useAgentView(() => ({
    total,
    loading: active.isLoading,
    results: items.slice(0, 10).map((t) => ({
      id: t.id,
      reference_no: t.reference_no,
      title: t.title,
      state: t.state_name,
      domain: t.domain_name,
      status: t.status,
      estimated_value: t.estimated_value,
      closes: t.bid_submission_end,
      days_left: t.days_left,
    })),
  }))

  const exportCsv = async () => {
    setExporting(true)
    try {
      const res = await api<Response>("/tenders/export.csv", { raw: true, query: toQuery({ ...filters, page: 1 }) })
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `tenders-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
      toast.success("Export ready", { description: "Up to 5,000 matching tenders." })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Export failed")
    } finally {
      setExporting(false)
    }
  }

  const { stateName, domainName } = useLabels()
  const suggestedName =
    [filters.q && `"${filters.q}"`, filters.domains.map(domainName).join(", "), filters.states.map(stateName).join(", ")]
      .filter(Boolean)
      .join(" in ") || "My tender search"

  const sidebar = (
    <FilterSidebar filters={filters} facets={search.data?.facets} onChange={(p) => update(p)} onReset={reset} />
  )

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero px-5 py-8 md:px-8 md:py-10">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <div className="relative mx-auto max-w-4xl space-y-4 text-center">
          <p className="text-xs font-semibold tracking-wider text-primary uppercase">Explore tenders</p>
          <h1 className="font-heading text-3xl font-bold tracking-tight md:text-4xl">
            Find the right <span className="text-gradient">public tenders</span> across India
          </h1>
          <p className="text-sm text-muted-foreground md:text-base">
            Search every state and UT, from 22 domains, with live facet counts. Save a search to get alerts.
          </p>
          <SearchBar
            className="text-left"
            value={filters.q}
            onSubmit={(q) => update({ q })}
            smart={smartToggle}
            smartAvailable={smartAvailable}
            onSmartChange={(on) => update({ smart: on ? "1" : null, sort: on ? "relevance" : filters.sort }, true)}
          />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="hidden lg:block">
          <div className="sticky top-20">{smart ? <SmartNote /> : sidebar}</div>
        </div>

        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="outline" className="lg:hidden" disabled={smart}>
                  <SlidersHorizontal /> Filters
                  {facetCount > 0 && <Badge className="ml-1 h-4.5 rounded-full px-1.5 text-[10px]">{facetCount}</Badge>}
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-[320px] overflow-y-auto p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>Filters</SheetTitle>
                  <SheetDescription>Narrow down the tender list</SheetDescription>
                </SheetHeader>
                <div className="p-3">{sidebar}</div>
              </SheetContent>
            </Sheet>
            <p className="mr-auto text-sm text-muted-foreground" aria-live="polite">
              {active.isLoading ? (
                "Searching…"
              ) : smart ? (
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="size-4 text-primary" /> {formatNumber(total)} AI matches for <strong className="text-foreground">"{filters.q}"</strong>
                </span>
              ) : (
                <>
                  <strong className="text-foreground tabular">{formatNumber(total)}</strong> tenders
                  {filters.q && (
                    <>
                      {" "}for <strong className="text-foreground">"{filters.q}"</strong>
                    </>
                  )}
                </>
              )}
            </p>
            {!smart && (
              <Select value={filters.sort} onValueChange={(v) => update({ sort: v as SortKey })}>
                <SelectTrigger className="w-44" aria-label="Sort by">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORTS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <ToggleGroup
              type="single"
              variant="outline"
              value={view}
              onValueChange={(v) => v && update({ view: v === "list" ? "list" : undefined }, false)}
              aria-label="Layout"
            >
              <ToggleGroupItem value="grid" aria-label="Grid view">
                <LayoutGrid />
              </ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label="List view">
                <List />
              </ToggleGroupItem>
            </ToggleGroup>
            {feature("saved_searches") && !smart && <SaveSearchDialog filters={toQuery({ ...filters, page: 1 })} suggestedName={suggestedName} />}
            {can("tender.export") && !smart && (
              <Button variant="outline" onClick={() => void exportCsv()} disabled={exporting || total === 0}>
                <Download /> {exporting ? "Exporting…" : "Export CSV"}
              </Button>
            )}
          </div>

          {!smart && <ActiveChips filters={filters} onChange={(p) => update(p)} />}

          {active.isLoading ? (
            view === "grid" ? (
              <TenderGridSkeleton />
            ) : (
              <TenderGridSkeleton count={4} />
            )
          ) : active.isError ? (
            <ErrorState error={active.error} onRetry={() => void active.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<SearchX />}
              title="No tenders match"
              description={facetCount ? "Try removing a filter or widening the value band." : "Try a different keyword or check the spelling."}
              action={
                facetCount ? (
                  <Button variant="outline" onClick={reset}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className={active.isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
              {view === "grid" ? (
                <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  {items.map((t) => (
                    <TenderGridCard key={t.id} tender={t} />
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  {items.map((t) => (
                    <TenderListRow key={t.id} tender={t} />
                  ))}
                </div>
              )}
              {!smart && (
                <PageControls
                  className="mt-2"
                  page={filters.page}
                  pageSize={PAGE_SIZE}
                  total={total}
                  onPageChange={(page) => {
                    update({ page }, false)
                    window.scrollTo({ top: 0, behavior: "smooth" })
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function SmartNote() {
  return (
    <div className="space-y-2 rounded-xl border bg-gradient-to-br from-primary/10 to-transparent p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <Sparkles className="size-4 text-primary" /> Smart search is on
      </p>
      <p className="text-muted-foreground">
        Results are ranked by meaning, not keywords, across all open tenders. Turn smart search off to use filters, sorting and export.
      </p>
    </div>
  )
}
