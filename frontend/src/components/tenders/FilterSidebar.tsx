import { RotateCcw, Search } from "lucide-react"
import { useId, useMemo, useState, type ReactNode } from "react"

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { formatNumber } from "@/lib/format"
import { useDomains, useEnums, useStates } from "@/lib/queries"
import type { Facet, SearchResponse, TenderStatus } from "@/lib/types"
import { TENDER_STATUS } from "@/lib/format"
import { cn } from "@/lib/utils"

import { VALUE_BANDS, activeFilterCount, bandFor, type ListKey, type TenderFilters } from "./filters"

interface Option {
  key: string
  label: string
  count?: number
  hint?: string
}

/** Merges reference options with facet counts so zero-count options still render (dimmed). */
function withCounts(options: Option[], facets: Facet[] | undefined): Option[] {
  const counts = new Map((facets ?? []).map((f) => [f.key, f.count]))
  return options.map((o) => ({ ...o, count: facets ? (counts.get(o.key) ?? 0) : undefined }))
}

function FacetList({
  name,
  options,
  selected,
  onToggle,
  searchable,
  limit = 8,
}: {
  name: string
  options: Option[]
  selected: string[]
  onToggle: (key: string) => void
  searchable?: boolean
  limit?: number
}) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState(false)
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    const list = term ? options.filter((o) => o.label.toLowerCase().includes(term)) : options
    // Selected first, then by count (when known), then by label.
    return [...list].sort(
      (a, b) =>
        Number(selected.includes(b.key)) - Number(selected.includes(a.key)) ||
        (b.count ?? 0) - (a.count ?? 0) ||
        a.label.localeCompare(b.label),
    )
  }, [options, query, selected])
  const visible = expanded || query ? filtered : filtered.slice(0, limit)

  return (
    <div className="space-y-2">
      {searchable && (
        <div className="relative">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            aria-label={`Find ${name}`}
            placeholder={`Find ${name}…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 pl-8 text-sm"
          />
        </div>
      )}
      <ul className="space-y-0.5" aria-label={name}>
        {visible.map((o) => {
          const checked = selected.includes(o.key)
          const cid = `${id}-${o.key}`
          return (
            <li key={o.key}>
              <label
                htmlFor={cid}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-sm hover:bg-muted/60",
                  o.count === 0 && !checked && "opacity-50",
                )}
              >
                <Checkbox id={cid} checked={checked} onCheckedChange={() => onToggle(o.key)} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.count !== undefined && (
                  <span className="shrink-0 text-xs text-muted-foreground tabular">{formatNumber(o.count)}</span>
                )}
              </label>
            </li>
          )
        })}
        {visible.length === 0 && <li className="px-1.5 py-1 text-xs text-muted-foreground">No matches</li>}
      </ul>
      {!query && filtered.length > limit && (
        <Button variant="link" size="sm" className="h-auto px-1.5 text-xs" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer" : `Show all ${filtered.length}`}
        </Button>
      )}
    </div>
  )
}

function Section({ value, title, count, children }: { value: string; title: string; count?: number; children: ReactNode }) {
  return (
    <AccordionItem value={value} className="border-b last:border-b-0">
      <AccordionTrigger className="py-3 text-sm font-semibold hover:no-underline">
        <span className="flex items-center gap-2">
          {title}
          {count ? (
            <Badge className="h-4.5 min-w-4.5 rounded-full px-1 text-[10px] tabular">{count}</Badge>
          ) : null}
        </span>
      </AccordionTrigger>
      <AccordionContent className="pb-4">{children}</AccordionContent>
    </AccordionItem>
  )
}

/** Faceted filter panel. Every change is a patch on the URL-backed filters. */
export function FilterSidebar({
  filters,
  facets,
  onChange,
  onReset,
  className,
}: {
  filters: TenderFilters
  facets?: SearchResponse["facets"]
  onChange: (patch: Partial<TenderFilters>) => void
  onReset: () => void
  className?: string
}) {
  const states = useStates().data ?? []
  const domains = useDomains().data ?? []
  const enums = useEnums().data
  const emdId = useId()
  const mseId = useId()

  const toggle = (key: ListKey, value: string) => {
    const current = filters[key]
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
    const patch: Partial<TenderFilters> = { [key]: next }
    // Dependent filters: districts only make sense for one state; categories follow domains.
    if (key === "states" && next.length !== 1) patch.districts = []
    if (key === "domains") {
      const allowed = new Set(domains.filter((d) => next.includes(d.key)).flatMap((d) => d.categories))
      patch.categories = filters.categories.filter((c) => allowed.has(c))
    }
    onChange(patch)
  }

  const stateOptions = withCounts(
    states.map((s) => ({ key: s.code, label: s.name })),
    facets?.states,
  )
  const domainOptions = withCounts(
    domains.map((d) => ({ key: d.key, label: d.name })),
    facets?.domains,
  )
  const statusOptions = withCounts(
    (Object.keys(TENDER_STATUS) as TenderStatus[])
      .filter((s) => s !== "draft")
      .map((s) => ({ key: s, label: TENDER_STATUS[s].label })),
    facets?.statuses,
  )
  const typeOptions = withCounts(
    (enums?.tender_types ?? []).map((o) => ({ key: o.value, label: o.label })),
    facets?.tender_types,
  )
  const procOptions = withCounts(
    (enums?.procurement_categories ?? []).map((o) => ({ key: o.value, label: o.label })),
    facets?.procurement_categories,
  )
  const categoryOptions = domains
    .filter((d) => filters.domains.includes(d.key))
    .flatMap((d) => d.categories.map((c) => ({ key: c, label: c })))
  const singleState = filters.states.length === 1 ? states.find((s) => s.code === filters.states[0]) : undefined
  const band = bandFor(filters.min_value, filters.max_value)
  const total = activeFilterCount(filters)

  return (
    <aside aria-label="Filters" className={cn("rounded-xl border bg-card", className)}>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <p className="font-heading font-semibold">
          Filters {total > 0 && <span className="text-primary tabular">({total})</span>}
        </p>
        <Button variant="ghost" size="sm" onClick={onReset} disabled={total === 0} className="h-7 text-xs">
          <RotateCcw className="size-3.5" /> Reset
        </Button>
      </div>
      <Accordion type="multiple" defaultValue={["states", "domains", "status", "value", "closing"]} className="px-4">
        <Section value="states" title="State / UT" count={filters.states.length}>
          <FacetList
            name="states"
            options={stateOptions}
            selected={filters.states}
            onToggle={(k) => toggle("states", k)}
            searchable
          />
        </Section>
        {singleState && singleState.districts.length > 0 && (
          <Section value="districts" title={`Districts · ${singleState.name}`} count={filters.districts.length}>
            <FacetList
              name="districts"
              options={singleState.districts.map((d) => ({ key: d, label: d }))}
              selected={filters.districts}
              onToggle={(k) => toggle("districts", k)}
              searchable={singleState.districts.length > 8}
            />
          </Section>
        )}
        <Section value="domains" title="Domain" count={filters.domains.length}>
          <FacetList
            name="domains"
            options={domainOptions}
            selected={filters.domains}
            onToggle={(k) => toggle("domains", k)}
            searchable
          />
        </Section>
        {categoryOptions.length > 0 && (
          <Section value="categories" title="Category" count={filters.categories.length}>
            <FacetList
              name="categories"
              options={categoryOptions}
              selected={filters.categories}
              onToggle={(k) => toggle("categories", k)}
              searchable={categoryOptions.length > 8}
            />
          </Section>
        )}
        <Section value="status" title="Status" count={filters.statuses.length}>
          <FacetList
            name="statuses"
            options={statusOptions}
            selected={filters.statuses}
            onToggle={(k) => toggle("statuses", k)}
          />
          {filters.statuses.length === 0 && (
            <p className="mt-1 px-1.5 text-[11px] text-muted-foreground">Showing open tenders by default.</p>
          )}
        </Section>
        <Section value="value" title="Estimated value" count={band || filters.min_value || filters.max_value ? 1 : 0}>
          <div role="radiogroup" aria-label="Value band" className="grid gap-1.5">
            {VALUE_BANDS.map((b) => {
              const on = band === b.key
              return (
                <button
                  key={b.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onChange(on ? { min_value: null, max_value: null } : { min_value: b.min, max_value: b.max })}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-left text-sm transition-colors hover:border-primary/50",
                    on && "border-primary bg-primary/10 font-medium text-primary",
                  )}
                >
                  {b.label}
                </button>
              )
            })}
          </div>
        </Section>
        <Section value="closing" title="Closing date" count={filters.closing_from || filters.closing_to ? 1 : 0}>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="closing-from" className="text-xs text-muted-foreground">
                From
              </Label>
              <Input
                id="closing-from"
                type="date"
                value={filters.closing_from ?? ""}
                onChange={(e) => onChange({ closing_from: e.target.value || null })}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="closing-to" className="text-xs text-muted-foreground">
                To
              </Label>
              <Input
                id="closing-to"
                type="date"
                min={filters.closing_from ?? undefined}
                value={filters.closing_to ?? ""}
                onChange={(e) => onChange({ closing_to: e.target.value || null })}
                className="h-8 text-sm"
              />
            </div>
          </div>
        </Section>
        <Section value="type" title="Tender type" count={filters.tender_types.length}>
          <FacetList
            name="tender types"
            options={typeOptions}
            selected={filters.tender_types}
            onToggle={(k) => toggle("tender_types", k)}
          />
        </Section>
        <Section value="procurement" title="Procurement category" count={filters.procurement_categories.length}>
          <FacetList
            name="procurement categories"
            options={procOptions}
            selected={filters.procurement_categories}
            onToggle={(k) => toggle("procurement_categories", k)}
          />
        </Section>
        <Section value="policy" title="Policy" count={Number(filters.emd_exempt) + Number(filters.mse_preference)}>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={emdId} className="text-sm font-normal">
                EMD exemption allowed
              </Label>
              <Switch id={emdId} checked={filters.emd_exempt} onCheckedChange={(v) => onChange({ emd_exempt: v })} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={mseId} className="text-sm font-normal">
                MSE purchase preference
              </Label>
              <Switch
                id={mseId}
                checked={filters.mse_preference}
                onCheckedChange={(v) => onChange({ mse_preference: v })}
              />
            </div>
          </div>
        </Section>
      </Accordion>
    </aside>
  )
}
