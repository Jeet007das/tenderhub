// One fetch wrapper for the whole app.
// - Access token lives in memory only (never localStorage), refresh token is an httpOnly cookie.
// - A 401 triggers one silent refresh (single-flight) and a single retry.
// - While a UI-agent run is active in this tab, calls carry its ticket (X-Agent-Run) for the audit log.
import { AGENT_RUN_HEADER, activeTicket } from "@/agent/ticket"

import { rememberSignOut } from "./idle"

import type { ApiErrorBody, LoginResponse } from "./types"

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown
  readonly requestId?: string

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.requestId = requestId
  }

  /** Field-level messages from a 422, keyed by the last path segment. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {}
    if (Array.isArray(this.details)) {
      for (const d of this.details as { loc?: unknown[]; field?: string; msg?: string; message?: string }[]) {
        const key = d.field ?? (Array.isArray(d.loc) ? String(d.loc[d.loc.length - 1]) : "")
        if (key) out[key] = d.message ?? d.msg ?? "Invalid value"
      }
    }
    return out
  }
}

type Listener = (token: string | null) => void

class TokenStore {
  private token: string | null = null
  private expiresAt = 0
  private listeners = new Set<Listener>()

  get(): string | null {
    return this.token
  }

  set(token: string | null, expiresIn = 0): void {
    this.token = token
    this.expiresAt = token ? Date.now() + expiresIn * 1000 : 0
    this.listeners.forEach((l) => l(token))
  }

  msUntilExpiry(): number {
    return this.expiresAt - Date.now()
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

export const tokenStore = new TokenStore()
export const AUTH_EXPIRED_EVENT = "tenderhub:auth-expired"

type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>

export function qs(params?: Query): string {
  if (!params) return ""
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue
    if (Array.isArray(value)) {
      if (value.length) search.set(key, value.join(","))
    } else {
      search.set(key, String(value))
    }
  }
  const s = search.toString()
  return s ? `?${s}` : ""
}

interface RequestOptions {
  method?: string
  body?: unknown
  query?: Query
  signal?: AbortSignal
  headers?: Record<string, string>
  /** Skip the silent refresh (used by the auth endpoints themselves). */
  noRefresh?: boolean
  /** Return the raw Response (CSV downloads, streams). */
  raw?: boolean
}

let inFlight: Promise<LoginResponse | null> | null = null

/** Rotate the refresh cookie. Single-flight: concurrent callers share one request, because the
 *  server treats a second use of the same refresh token as theft and revokes the session. */
export function refreshSession(): Promise<LoginResponse | null> {
  inFlight ??= (async () => {
    try {
      const res = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
      if (!res.ok) {
        tokenStore.set(null)
        // The server ends a session nobody used for an hour (a closed tab, a sleeping computer): say so at sign-in.
        const body = (await res.json().catch(() => null)) as Partial<ApiErrorBody> | null
        if (body?.error?.code === "session_idle") rememberSignOut("idle")
        return null
      }
      const data = (await res.json()) as LoginResponse
      tokenStore.set(data.access_token, data.expires_in)
      return data
    } catch {
      return null
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

async function refreshOnce(): Promise<boolean> {
  return (await refreshSession()) !== null
}

async function toError(res: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> | null = null
  try {
    body = (await res.json()) as ApiErrorBody
  } catch {
    body = null
  }
  const err = body?.error
  return new ApiError(
    res.status,
    err?.code ?? `http_${res.status}`,
    err?.message ?? (res.status >= 500 ? "The server had a problem. Try again." : "Request failed."),
    err?.details,
    err?.request_id ?? res.headers.get("x-request-id") ?? undefined,
  )
}

// ---- failed requests, for the UI agent ------------------------------------------------------------------------------
// The last failed API calls, so the agent can tell the user what the server refused and why. Only the method, the path
// (never the query), the status and the server's own error code and message are kept: no headers, no bodies.
export interface ApiFailure {
  seq: number
  method: string
  path: string
  status: number
  code: string
  message: string
  request_id?: string
  /** Field-level messages from a 422, keyed by the full field path (boq.0.quantity). */
  fields?: Record<string, string>
}

const FAILURES: ApiFailure[] = []
let failureSeq = 0
/** Background polling and the chat's own calls aren't the page's problems. */
const QUIET = /^\/(ai\/(agent|chat|memory|models)|notifications\/unread-count)/

function fieldsOf(details: unknown): Record<string, string> | undefined {
  if (!Array.isArray(details)) return undefined
  const out: Record<string, string> = {}
  for (const d of details.slice(0, 12) as { loc?: unknown[]; field?: string; msg?: string; message?: string }[]) {
    const key =
      d.field ??
      (Array.isArray(d.loc) ? d.loc.filter((part) => part !== "body" && part !== "query").map(String).join(".") : "")
    if (key) out[key] = String(d.message ?? d.msg ?? "Invalid value").slice(0, 200)
  }
  return Object.keys(out).length ? out : undefined
}

function noteFailure(method: string, path: string, error: ApiError): void {
  const bare = path.split("?")[0]
  if (QUIET.test(bare)) return
  failureSeq += 1
  FAILURES.push({
    seq: failureSeq,
    method,
    path: bare.slice(0, 200),
    status: error.status,
    code: error.code,
    message: error.message.slice(0, 200),
    ...(error.requestId ? { request_id: error.requestId } : {}),
    ...(fieldsOf(error.details) ? { fields: fieldsOf(error.details) } : {}),
  })
  if (FAILURES.length > 30) FAILURES.shift()
}

/** A cursor for apiFailures(). */
export function apiCursor(): number {
  return failureSeq
}

/** Failed calls after the cursor (all kept ones when it is 0). */
export function apiFailures(since = 0): ApiFailure[] {
  return FAILURES.filter((f) => f.seq > since)
}

export async function apiFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const url = `/api${path}${qs(options.query)}`
  const method = options.method ?? (options.body !== undefined ? "POST" : "GET")
  const make = () => {
    const headers: Record<string, string> = { Accept: "application/json", ...options.headers }
    const token = tokenStore.get()
    if (token) headers.Authorization = `Bearer ${token}`
    const ticket = activeTicket()
    if (ticket && !(AGENT_RUN_HEADER in headers)) headers[AGENT_RUN_HEADER] = ticket
    let body: BodyInit | undefined
    if (options.body instanceof FormData) {
      body = options.body
    } else if (options.body !== undefined) {
      headers["Content-Type"] = "application/json"
      body = JSON.stringify(options.body)
    }
    return fetch(url, {
      method,
      headers,
      body,
      signal: options.signal,
      credentials: "same-origin",
    })
  }

  let res: Response
  try {
    res = await make()
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e
    const offline = new ApiError(0, "network_error", "Can't reach TenderHub. Check your connection and try again.")
    noteFailure(method, path, offline)
    throw offline
  }
  if (res.status === 401 && !options.noRefresh) {
    if (await refreshOnce()) {
      res = await make()
    } else {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
    }
  }
  if (!res.ok) {
    const error = await toError(res)
    noteFailure(method, path, error)
    throw error
  }
  return res
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await apiFetch(path, options)
  if (options.raw) return res as unknown as T
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export const http = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => api<T>(path, { query, signal }),
  post: <T>(path: string, body?: unknown, query?: Query) => api<T>(path, { method: "POST", body, query }),
  put: <T>(path: string, body?: unknown) => api<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) => api<T>(path, { method: "PATCH", body }),
  del: <T = void>(path: string) => api<T>(path, { method: "DELETE" }),
}

export interface SseEvent {
  event: string
  data: unknown
}

/** POST and read a text/event-stream response, calling onEvent for every event. */
export async function streamSse(
  path: string,
  body: unknown,
  onEvent: (e: SseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await apiFetch(path, {
    method: "POST",
    body,
    signal,
    headers: { Accept: "text/event-stream" },
  })
  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let sep: number
    while ((sep = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const chunk = buffer.slice(0, sep)
      buffer = buffer.slice(sep).replace(/^\r?\n\r?\n/, "")
      let event = "message"
      const data: string[] = []
      for (const line of chunk.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim()
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart())
      }
      if (!data.length) continue
      const raw = data.join("\n")
      let parsed: unknown = raw
      try {
        parsed = JSON.parse(raw)
      } catch {
        parsed = raw
      }
      onEvent({ event, data: parsed })
    }
  }
}
