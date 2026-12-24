// The app's map for the agent, built at runtime from the code itself so it can't drift: pages come from the
// router tree (src/app/router.tsx registers it here) and are filtered by what this user may open; forms and
// actions come from ./forms (loaded when a run starts, so the wizard's schema stays out of the main bundle).
// Sign-in, registration, password and invitation pages are public routes and are never part of it.
import { matchPath, type RouteObject } from "react-router"

import type { AgentManifest, AgentRouteSpec } from "@/lib/types"

export interface GuardSpec {
  perm?: string | string[]
  any?: boolean
  feature?: string
}

export interface AgentRouteHandle {
  crumb?: string
  guard?: GuardSpec
}

export interface Access {
  can: (perms: string | string[], opts?: { any?: boolean }) => boolean
  feature: (key: string) => boolean
}

interface RouteEntry extends AgentRouteSpec {
  guard: GuardSpec
}

/** Pages the agent must not open: its own chat (leaving would close it) and personal API tokens. */
const HIDDEN = new Set(["assistant", "assistant.sessionId", "developer"])

const HINTS: Record<string, { description?: string; query?: Record<string, string> }> = {
  dashboard: { description: "Overview: counts, closing soon, recommendations" },
  tenders: {
    description: "Search and filter all tenders (the explorer). Filters live in the URL query.",
    query: {
      q: "free-text search",
      states: "state codes, comma-separated (MH,KA); look codes up with list_states",
      districts: "district names, comma-separated",
      domains: "domain keys, comma-separated (look up with list_domains)",
      categories: "category names, comma-separated",
      tender_types: "open, limited, single, global, eoi, rfp, rfq, reverse_auction",
      procurement_categories: "goods, works, services, consultancy",
      statuses: "published, closed, awarded, cancelled …",
      min_value: "minimum estimated value in rupees",
      max_value: "maximum estimated value in rupees",
      closing_from: "bids closing on or after this date (ISO, e.g. 2026-12-24)",
      closing_to: "bids closing on or before this date (ISO)",
      emd_exempt: "true: only tenders allowing EMD exemption",
      mse_preference: "true: only tenders with MSE preference",
      sort: "relevance | deadline | newest | value_desc | value_asc",
      smart: "1: smart (AI meaning-based) search instead of keyword search; needs q",
      view: "grid | list",
      page: "result page, from 1",
      org_id: "only one buyer organisation's tenders (its UUID)",
    },
  },
  "tenders.id": {
    description: "One tender's details. Param id = the tender's UUID (find it with search_tenders).",
    query: { tab: "overview | eligibility | boq | documents | corrigenda | clarifications | insights" },
  },
  states: {
    description: "Statewise explorer: India tile map and a table of states",
    query: {
      metric: "count | active | value",
      region: "show one region only (e.g. West, South)",
      sort: "state_name | region | count | active | value",
      dir: "asc | desc",
    },
  },
  "states.code": {
    description: "Tenders in one state. Param code = state code (MH)",
    query: { district: "one district of the state", domain: "one domain key", page: "result page, from 1" },
  },
  watchlist: { description: "Tenders the user is watching", query: { view: "grid | list", page: "result page, from 1" } },
  "saved-searches": { description: "Saved searches and alerts" },
  calendar: {
    description:
      "Deadline calendar of published tenders (drafts are never on it). The scope toggle picks whose tenders: " +
      "watchlist (the default: only watched tenders), mine (my organisation's published tenders and my bids; " +
      "needs tender.create or bid.submit) or all (every published tender). For 'all tenders' open " +
      "/calendar?scope=all.",
    query: {
      scope: "watchlist | mine | all",
      month: "month shown, yyyy-MM (e.g. 2027-01)",
      hide: "event types to hide, comma-separated: bid_submission_end, bid_opening, prebid_meeting, clarification_end",
    },
  },
  analytics: {
    description: "Charts by state, domain, value and status",
    query: {
      scope: "all | mine (my organisation's tenders)",
      metric: "count | active | value",
      months: "6 | 12 | 24",
      states: "state codes, comma-separated",
      domains: "domain keys, comma-separated",
    },
  },
  market: {
    description: "Market intelligence: award prices, discounts, competition",
    query: { domain: "one domain key", state: "one state code" },
  },
  notifications: { description: "The user's notifications", query: { filter: "unread (only unread)", page: "page, from 1" } },
  "manage.tenders": {
    description: "Tenders the user's organisation created (drafts and published)",
    query: {
      status: "all | draft | published | closed | under_evaluation | awarded | cancelled",
      q: "search by title or reference",
      page: "page, from 1",
    },
  },
  "manage.tenders.new": { description: "Create a new tender (the 9-step wizard, form tender_wizard)" },
  "manage.tenders.id.edit": { description: "Edit a draft tender (form tender_wizard). Param id = tender UUID" },
  "manage.import": { description: "Import tenders from a CSV file" },
  bids: {
    description: "The user's bids",
    query: {
      status: "all | draft | submitted | technically_qualified | awarded | not_awarded | disqualified | withdrawn",
      page: "page, from 1",
    },
  },
  evaluation: { description: "Tenders waiting for bid evaluation" },
  knowledge: { description: "The AI knowledge base (documents the assistant reads)" },
  profile: { description: "The user's profile and sessions", query: { tab: "profile | security | organization" } },
  "admin.users": { description: "Administration: users" },
  "admin.features": { description: "Administration: feature switches (action feature.toggle)" },
  "admin.audit": { description: "Administration: audit log of every privileged change" },
  "admin.agent": { description: "Administration: UI agent sessions and runs" },
}

let tree: RouteObject[] = []

/** Called once by src/app/router.tsx with its route tree. */
export function registerRouteTree(routes: RouteObject[]): void {
  tree = routes
}

/** "/manage/tenders/:id/edit" → "manage.tenders.id.edit"; "/tenders" → "tenders". */
export function routeIdFor(path: string): string {
  const parts = path
    .split("/")
    .filter(Boolean)
    .map((seg) => (seg.startsWith(":") ? seg.slice(1) : seg))
  return parts.join(".") || "home"
}

function join(base: string, path?: string): string {
  if (!path) return base || "/"
  if (path.startsWith("/")) return path
  return `${base.replace(/\/$/, "")}/${path}`
}

function walk(routes: RouteObject[], base: string, parentCrumb: string | undefined, out: RouteEntry[]): void {
  for (const r of routes) {
    const handle = (r.handle ?? {}) as AgentRouteHandle
    const path = r.index ? base || "/" : join(base, r.path)
    const crumb = handle.crumb ?? (r.index ? parentCrumb : undefined)
    const isPage = Boolean(r.element) && (Boolean(handle.guard) || Boolean(handle.crumb))
    if (isPage && r.path !== "*" && crumb) {
      const id = routeIdFor(path)
      if (!HIDDEN.has(id)) {
        out.push({ id, path, title: crumb, guard: handle.guard ?? {}, ...HINTS[id] })
      }
    }
    if (r.children) walk(r.children, r.path === undefined && !r.index ? base : path, handle.crumb ?? parentCrumb, out)
  }
}

/** Every agent-visible page in the tree, before access filtering. */
export function allRoutes(routes: RouteObject[] = tree): RouteEntry[] {
  const out: RouteEntry[] = []
  walk(routes, "", undefined, out)
  const seen = new Set<string>()
  return out.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
}

function allowed(guard: GuardSpec, access: Access): boolean {
  if (guard.feature && !access.feature(guard.feature)) return false
  if (guard.perm && !access.can(guard.perm, { any: guard.any })) return false
  return true
}

/** The manifest for this user: pages they may open, and the forms and actions on those pages. */
export async function buildManifest(access: Access, routes: RouteObject[] = tree): Promise<AgentManifest> {
  const { ACTIONS, FORMS } = await import("./forms")
  const visible = allRoutes(routes).filter((r) => allowed(r.guard, access))
  const ids = new Set(visible.map((r) => r.id))
  return {
    app: "tenderhub",
    routes: visible.map(({ guard: _guard, ...spec }) => spec),
    forms: FORMS.filter((f) => f.route_ids.some((id) => ids.has(id))),
    actions: ACTIONS.filter((a) => a.route_ids.some((id) => ids.has(id))),
  }
}

/** The most specific manifest route matching a pathname (static segments beat params). */
export function matchRoute(routes: AgentRouteSpec[], pathname: string): AgentRouteSpec | null {
  const hits = routes.filter((r) => matchPath({ path: r.path, end: true }, pathname))
  if (!hits.length) return null
  const score = (r: AgentRouteSpec) => r.path.split("/").filter((s) => s && !s.startsWith(":")).length
  return hits.sort((a, b) => score(b) - score(a))[0]
}
