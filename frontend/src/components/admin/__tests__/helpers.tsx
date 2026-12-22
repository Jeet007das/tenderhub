import type { ReactElement, ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { AuthProvider } from "@/lib/auth"
import type { Me } from "@/lib/types"
import { jsonResponse } from "@/test/utils"

export const ALL_PERMS = [
  "admin.users.view",
  "admin.users.manage",
  "admin.admins.manage",
  "admin.roles.manage",
  "admin.menus.manage",
  "admin.features.manage",
  "admin.orgs.manage",
  "admin.audit.view",
  "admin.system.view",
  "tools.manage",
  "ai.settings",
  "tender.view",
  "tender.create",
  "dashboard.view",
]

export function makeMe(over: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    email: "root@tenderhub.test",
    full_name: "Root Admin",
    phone: null,
    designation: null,
    avatar_document_id: null,
    status: "active",
    email_verified: true,
    organization: { id: "org-p", name: "TenderHub", type: "platform" },
    roles: [{ key: "super_admin", name: "Super administrator" }],
    permissions: ALL_PERMS,
    features: {},
    is_super_admin: true,
    created_at: "2026-01-01T00:00:00Z",
    last_login_at: null,
    ...over,
  }
}

export interface Call {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
}
type Handler = unknown | ((call: Call) => unknown)

/**
 * Stub fetch with a route table keyed "METHOD /api/path" (query ignored). /api/auth/refresh and
 * /api/me answer with `me`. Unmatched routes get a 404 error envelope. Returns the recorded calls.
 */
export function mockApi(routes: Record<string, Handler>, me: Me = makeMe()) {
  const calls: Call[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost")
    const method = (init?.method ?? "GET").toUpperCase()
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    const call = { method, path: url.pathname, query: url.searchParams, body }
    calls.push(call)
    if (url.pathname === "/api/auth/refresh") return jsonResponse({ access_token: "t", token_type: "bearer", expires_in: 900, user: me })
    if (method === "GET" && url.pathname === "/api/me") return jsonResponse(me)
    if (method === "GET" && url.pathname === "/api/me/navigation") return jsonResponse({ groups: [] })
    const h = routes[`${method} ${url.pathname}`]
    if (h === undefined) return jsonResponse({ error: { code: "not_found", message: `No mock for ${method} ${url.pathname}`, details: null, request_id: "test" } }, 404)
    const out = typeof h === "function" ? (h as (c: Call) => unknown)(call) : h
    return out instanceof Response ? out : jsonResponse(out)
  })
  vi.stubGlobal("fetch", fn)
  return { fn, calls, find: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path) }
}

/** Like renderWithProviders, plus the real AuthProvider (fed by the mocked /auth/refresh). */
export function renderAdmin(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <TooltipProvider>
          <MemoryRouter>{children}</MemoryRouter>
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
  return { client, ...render(ui, { wrapper: Wrapper }) }
}

export function page<T>(items: T[], total = items.length) {
  return { items, total, page: 1, page_size: 20 }
}
