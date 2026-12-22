import { vi } from "vitest"

import { jsonResponse } from "@/test/utils"
import type { DomainMeta, Enums, Me, StateMeta, TenderCard } from "@/lib/types"

type Handler = (url: URL, init: RequestInit | undefined) => unknown
export interface Call {
  method: string
  url: URL
  body: unknown
}

/** Routes "METHOD /api/path" → handler or static body. Unknown routes answer 404. Returns the call log. */
export function mockFetch(routes: Record<string, Handler | unknown>): Call[] {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost")
      const method = init?.method ?? "GET"
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      const route = routes[`${method} ${url.pathname}`]
      if (route === undefined) {
        return jsonResponse({ error: { code: "not_found", message: "Not found", details: null, request_id: "t" } }, 404)
      }
      const body = typeof route === "function" ? (route as Handler)(url, init) : route
      return body instanceof Response ? body : jsonResponse(body ?? {})
    }),
  )
  return calls
}

export const STATES: StateMeta[] = [
  { code: "MH", name: "Maharashtra", kind: "state", region: "West", tile_x: 2, tile_y: 4, capital: "Mumbai", districts: ["Pune", "Thane"] },
  { code: "KA", name: "Karnataka", kind: "state", region: "South", tile_x: 2, tile_y: 5, capital: "Bengaluru", districts: ["Mysuru"] },
  { code: "DL", name: "Delhi", kind: "ut", region: "North", tile_x: 3, tile_y: 1, capital: "New Delhi", districts: [] },
]

export const DOMAINS: DomainMeta[] = [
  { key: "civil_works", name: "Civil works", icon: "hard-hat", categories: ["Roads", "Bridges"] },
  { key: "it_services", name: "IT services", icon: "monitor", categories: ["Software"] },
]

export const ENUMS: Enums = {
  tender_types: [{ value: "open", label: "Open tender" }],
  procurement_categories: [{ value: "works", label: "Works" }],
  forms_of_contract: [],
  evaluation_methods: [],
  tender_statuses: [{ value: "published", label: "Published" }],
  bid_statuses: [],
  emd_modes: [],
  mii_classes: [],
  document_kinds: [],
}

export const META_ROUTES = {
  "GET /api/meta/states": STATES,
  "GET /api/meta/domains": DOMAINS,
  "GET /api/meta/enums": ENUMS,
}

export function tender(over: Partial<TenderCard> = {}): TenderCard {
  return {
    id: "t1",
    reference_no: "MH/PWD/2026/0042",
    title: "Resurfacing of Pune ring road",
    summary: "Bituminous resurfacing of 12 km.",
    buyer_org_id: "o1",
    buyer_org_name: "PWD Maharashtra",
    state_code: "MH",
    state_name: "Maharashtra",
    district: "Pune",
    domain_key: "civil_works",
    domain_name: "Civil works",
    category: "Roads",
    procurement_category: "works",
    tender_type: "open",
    estimated_value: 25_000_000,
    emd_amount: 500_000,
    emd_exempt_allowed: true,
    published_at: "2026-12-01T10:00:00Z",
    bid_submission_end: new Date(Date.now() + 5 * 86400_000).toISOString(),
    status: "published",
    days_left: 5,
    is_watched: false,
    tags: [],
    bid_count: 3,
    is_demo: true,
    ...over,
  }
}

export function me(over: Partial<Me> = {}): Me {
  return {
    id: "u1",
    email: "vendor@example.test",
    full_name: "Asha Rao",
    phone: null,
    designation: null,
    avatar_document_id: null,
    status: "active",
    email_verified: true,
    organization: { id: "org-v", name: "Rao Infra", type: "vendor" },
    roles: [{ key: "bidder", name: "Bidder" }],
    permissions: ["tender.view", "bid.submit", "tender.export"],
    features: {},
    is_super_admin: false,
    created_at: "2026-01-01T00:00:00Z",
    last_login_at: null,
    ...over,
  }
}

/** A useAuth() value for vi.mock("@/lib/auth"). */
export function authValue(user: Me) {
  return {
    status: "authenticated" as const,
    user,
    login: vi.fn(),
    setSession: vi.fn(),
    logout: vi.fn(),
    reloadUser: vi.fn(),
    can: (perms: string | string[], opts?: { any?: boolean }) => {
      const list = Array.isArray(perms) ? perms : [perms]
      const has = (p: string) => user.is_super_admin || user.permissions.includes(p)
      return opts?.any ? list.some(has) : list.every(has)
    },
    feature: (key: string) => user.features[key] ?? true,
  }
}
