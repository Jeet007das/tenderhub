// Search filters <-> URL search params. The URL is the source of truth for Explore.

export const VALUE_BANDS = [
  { key: "lt10l", label: "Under ₹10 L", min: null, max: 1_000_000 },
  { key: "10l-1cr", label: "₹10 L – ₹1 Cr", min: 1_000_000, max: 10_000_000 },
  { key: "1-10cr", label: "₹1 – 10 Cr", min: 10_000_000, max: 100_000_000 },
  { key: "10-100cr", label: "₹10 – 100 Cr", min: 100_000_000, max: 1_000_000_000 },
  { key: "gt100cr", label: "Over ₹100 Cr", min: 1_000_000_000, max: null },
] as const

export const SORTS = [
  { value: "relevance", label: "Best match" },
  { value: "deadline", label: "Closing soonest" },
  { value: "newest", label: "Newest" },
  { value: "value_desc", label: "Value: high to low" },
  { value: "value_asc", label: "Value: low to high" },
] as const

export type SortKey = (typeof SORTS)[number]["value"]

export interface TenderFilters {
  q: string
  states: string[]
  districts: string[]
  domains: string[]
  categories: string[]
  tender_types: string[]
  procurement_categories: string[]
  statuses: string[]
  min_value: number | null
  max_value: number | null
  closing_from: string | null
  closing_to: string | null
  emd_exempt: boolean
  mse_preference: boolean
  org_id: string | null
  sort: SortKey
  page: number
}

export const LIST_KEYS = [
  "states",
  "districts",
  "domains",
  "categories",
  "tender_types",
  "procurement_categories",
  "statuses",
] as const
export type ListKey = (typeof LIST_KEYS)[number]

const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : [])
const num = (v: string | null) => (v === null || v === "" || Number.isNaN(Number(v)) ? null : Number(v))

export function parseFilters(params: URLSearchParams): TenderFilters {
  const sort = params.get("sort") as SortKey | null
  return {
    q: params.get("q") ?? "",
    states: list(params.get("states")),
    districts: list(params.get("districts")),
    domains: list(params.get("domains")),
    categories: list(params.get("categories")),
    tender_types: list(params.get("tender_types")),
    procurement_categories: list(params.get("procurement_categories")),
    statuses: list(params.get("statuses")),
    min_value: num(params.get("min_value")),
    max_value: num(params.get("max_value")),
    closing_from: params.get("closing_from"),
    closing_to: params.get("closing_to"),
    emd_exempt: params.get("emd_exempt") === "true",
    mse_preference: params.get("mse_preference") === "true",
    org_id: params.get("org_id"),
    sort: SORTS.some((s) => s.value === sort) ? (sort as SortKey) : "relevance",
    page: Math.max(1, Number(params.get("page")) || 1),
  }
}

/** Query object for GET /api/tenders/search (and saved-search filters). Drops empty values. */
export function toQuery(f: Partial<TenderFilters>, pageSize?: number): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {}
  if (f.q) out.q = f.q
  for (const k of LIST_KEYS) {
    const v = f[k]
    if (v && v.length) out[k] = v
  }
  if (f.min_value !== null && f.min_value !== undefined) out.min_value = f.min_value
  if (f.max_value !== null && f.max_value !== undefined) out.max_value = f.max_value
  if (f.closing_from) out.closing_from = f.closing_from
  if (f.closing_to) out.closing_to = f.closing_to
  if (f.emd_exempt) out.emd_exempt = true
  if (f.mse_preference) out.mse_preference = true
  if (f.org_id) out.org_id = f.org_id
  if (f.sort && f.sort !== "relevance") out.sort = f.sort
  if (f.page && f.page > 1) out.page = f.page
  if (pageSize) out.page_size = pageSize
  return out
}

/** URLSearchParams for a filter object (used by saved searches "Run"). */
export function toSearchParams(filters: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value === null || value === undefined || value === "" || value === false) continue
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(","))
    } else params.set(key, String(value))
  }
  return params
}

export function activeFilterCount(f: TenderFilters): number {
  let n = 0
  for (const k of LIST_KEYS) n += f[k].length
  if (f.min_value !== null || f.max_value !== null) n++
  if (f.closing_from || f.closing_to) n++
  if (f.emd_exempt) n++
  if (f.mse_preference) n++
  return n
}

export function bandFor(min: number | null, max: number | null): string | null {
  return VALUE_BANDS.find((b) => b.min === min && b.max === max)?.key ?? null
}
