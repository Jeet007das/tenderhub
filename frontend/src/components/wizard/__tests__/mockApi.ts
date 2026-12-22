// Route-table fetch mock for tests in fork B's folders. Keys are "METHOD /api/path", with
// ":param" segments allowed. Unmatched requests get a 404 error envelope.
import { vi } from "vitest"

import { jsonResponse } from "@/test/utils"

export interface Call {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
}
type Handler = unknown | ((call: Call) => unknown)

export function mockApi(routes: Record<string, Handler>) {
  const calls: Call[] = []
  const patterns = Object.entries(routes).map(([key, handler]) => {
    const [method, path] = key.split(" ")
    const re = new RegExp(`^${path.replace(/:[^/]+/g, "[^/]+")}$`)
    return { method, re, handler }
  })
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), "http://localhost")
    const method = (init.method ?? "GET").toUpperCase()
    const body = typeof init.body === "string" ? JSON.parse(init.body) : (init.body ?? null)
    const call = { method, path: url.pathname, query: url.searchParams, body }
    calls.push(call)
    const hit = patterns.find((p) => p.method === method && p.re.test(url.pathname))
    if (!hit) return jsonResponse({ error: { code: "not_found", message: `No mock for ${method} ${url.pathname}`, details: null, request_id: "t" } }, 404)
    const out = typeof hit.handler === "function" ? await (hit.handler as (c: Call) => unknown)(call) : hit.handler
    if (out instanceof Response) return out
    if (out === null) return new Response(null, { status: 204 })
    return jsonResponse(out)
  })
  vi.stubGlobal("fetch", fn)
  return { fn, calls }
}

/** A text/event-stream response with the given events. */
export function sseResponse(events: [string, unknown][]): Response {
  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const [event, data] of events) controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

export const AUTH = {
  status: "authenticated",
  user: {
    id: "u1",
    email: "officer@buyer.test",
    full_name: "Asha Rao",
    phone: null,
    designation: null,
    avatar_document_id: null,
    status: "active",
    email_verified: true,
    organization: { id: "o1", name: "PWD Maharashtra", type: "buyer" },
    roles: [{ key: "procurement_officer", name: "Procurement officer" }],
    permissions: [],
    features: {},
    is_super_admin: false,
    created_at: "2026-01-01T00:00:00Z",
    last_login_at: null,
  },
  can: () => true,
  feature: () => true,
  reloadUser: async () => {},
  login: async () => {},
  logout: async () => {},
  setSession: () => {},
}
