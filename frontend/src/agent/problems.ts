// What went wrong on the page, for the UI agent: field errors, error toasts and alerts, error pages, open dialogs,
// the wizard's save status, failed API calls and script errors. The agent reads it after every step (and Playwright
// through the page hook), so it can fix a value, ask the user for a missing detail, or say exactly what the server
// refused. Only labels and messages are read, never what is typed into a field.
import { toast } from "sonner"

import { apiCursor, apiFailures } from "@/lib/api"

import { AGENT_SKIP } from "./controls"

/** Changes on every page load: a cursor from an earlier load means "everything since this load". */
const PAGE_ID = Math.random().toString(36).slice(2, 10)
const MAX = 10

export interface ProblemMark {
  page: string
  toast: number
  api: number
  runtime: number
}

export interface Problems {
  /** True when something here should stop the agent or make it ask. */
  blocking: boolean
  fields: { name: string | null; label: string; message: string }[]
  alerts: { tone: "error" | "warning"; text: string }[]
  /** Whole-page states: error, no_access, feature_off, not_found, crash. */
  states: { kind: string; text: string }[]
  toasts: { type: "error" | "warning"; title: string; description?: string }[]
  api: { method: string; path: string; status: number; code: string; message: string; fields?: Record<string, string> }[]
  runtime: string[]
  dialogs: string[]
  save?: string
}

const clip = (s: string | null | undefined, n = 200) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n)

function shown(el: Element): boolean {
  if (el.closest(AGENT_SKIP)) return false
  const h = el as HTMLElement
  if (typeof h.checkVisibility === "function") return h.checkVisibility()
  return el.getClientRects().length > 0
}

// ---- script errors ------------------------------------------------------------------------------------------------
let runtimeSeq = 0
const RUNTIME: { seq: number; message: string }[] = []
const NOISE = /ResizeObserver loop|AbortError|Encountered a script tag/

export function noteRuntime(message: string): void {
  const text = clip(message)
  if (!text || NOISE.test(text)) return
  runtimeSeq += 1
  RUNTIME.push({ seq: runtimeSeq, message: text })
  if (RUNTIME.length > 20) RUNTIME.shift()
}

/** Listen for uncaught errors while the agent hook is installed; returns the cleanup. */
export function watchRuntimeErrors(): () => void {
  const onError = (e: ErrorEvent) => noteRuntime(e.message || String(e.error ?? ""))
  const onRejection = (e: PromiseRejectionEvent) => {
    const reason = e.reason as { name?: string; message?: string } | undefined
    // ApiError rejections are already in the failed-requests list.
    if (reason?.name === "ApiError" || (reason && "status" in reason && "code" in reason)) return
    noteRuntime(reason?.message ?? String(e.reason ?? ""))
  }
  window.addEventListener("error", onError)
  window.addEventListener("unhandledrejection", onRejection)
  return () => {
    window.removeEventListener("error", onError)
    window.removeEventListener("unhandledrejection", onRejection)
  }
}

// ---- toasts ---------------------------------------------------------------------------------------------------------
interface ToastItem {
  id: number | string
  type?: string
  title?: unknown
  description?: unknown
}

function toastHistory(): ToastItem[] {
  try {
    return (toast.getHistory() as ToastItem[]).filter((t) => typeof t.id === "number")
  } catch {
    return []
  }
}

function lastToastId(): number {
  return toastHistory().reduce((max, t) => Math.max(max, t.id as number), 0)
}

const asText = (v: unknown) => (typeof v === "string" || typeof v === "number" ? clip(String(v)) : "")

// ---- the read -------------------------------------------------------------------------------------------------------
/** Cursors for "what happened after this point". */
export function markProblems(): ProblemMark {
  return { page: PAGE_ID, toast: lastToastId(), api: apiCursor(), runtime: runtimeSeq }
}

function fieldErrors(): Problems["fields"] {
  const out: Problems["fields"] = []
  const covered = new Set<Element>()
  for (const err of document.querySelectorAll('[data-slot="field-error"]')) {
    if (!shown(err)) continue
    const box = err.closest('[data-slot="field"],[data-slot="field-set"]')
    const control =
      box?.querySelector("[data-agent-field]") ?? box?.querySelector('[aria-invalid="true"]') ?? box?.querySelector("[name]")
    if (control) covered.add(control)
    const name = control?.getAttribute("data-agent-field") ?? control?.getAttribute("name") ?? null
    const labelEl = box?.querySelector('[data-slot="field-label"],[data-slot="field-legend"],legend')
    const label = clip(labelEl?.textContent?.replace(/\*\s*$/, "") ?? name ?? "", 80)
    out.push({ name, label: rowLabel(name, label), message: clip(err.textContent) })
    if (out.length >= MAX) return out
  }
  // Table cells (the bill of quantities) show their error as a tooltip only.
  for (const el of document.querySelectorAll('[aria-invalid="true"]')) {
    if (covered.has(el) || !shown(el) || el.closest('[data-slot="field"],[data-slot="field-set"]')) continue
    const name = el.getAttribute("data-agent-field") ?? el.getAttribute("name")
    const label = clip(el.getAttribute("aria-label") ?? name ?? "", 80)
    out.push({ name, label: rowLabel(name, label), message: clip(el.getAttribute("title") || "Invalid value") })
    if (out.length >= MAX) break
  }
  return out
}

/** "eligibility.2.description" → "Eligibility row 3 · Requirement". */
function rowLabel(name: string | null, label: string): string {
  const m = name ? /^(\w+)\.(\d+)\.(\w+)$/.exec(name) : null
  if (!m) return label
  const list = { eligibility: "Eligibility row", boq: "BOQ line", cover_details: "Cover" }[m[1]] ?? m[1]
  return `${list} ${Number(m[2]) + 1} · ${label || m[3]}`
}

function alerts(): Problems["alerts"] {
  const out: Problems["alerts"] = []
  for (const el of document.querySelectorAll('[data-slot="alert"]')) {
    if (!shown(el)) continue
    const tone = el.getAttribute("data-tone") ?? el.getAttribute("data-variant")
    const kind = tone === "destructive" || tone === "error" ? "error" : tone === "warning" ? "warning" : null
    if (!kind) continue
    out.push({ tone: kind, text: clip(el.textContent) })
    if (out.length >= MAX) break
  }
  return out
}

function states(): Problems["states"] {
  const out: Problems["states"] = []
  for (const el of document.querySelectorAll("[data-agent-problem]")) {
    if (!shown(el)) continue
    out.push({ kind: el.getAttribute("data-agent-problem") ?? "error", text: clip(el.textContent) })
    if (out.length >= MAX) break
  }
  return out
}

function dialogs(): string[] {
  const out: string[] = []
  for (const el of document.querySelectorAll('[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]')) {
    if (el.closest(AGENT_SKIP)) continue
    const title = el.querySelector('[data-slot$="-title"]')?.textContent ?? el.getAttribute("aria-label") ?? "Dialog"
    out.push(clip(title, 120))
  }
  return out.slice(0, MAX)
}

/** Everything wrong now, plus toasts, failed calls and script errors since the mark. */
export function readProblems(since?: ProblemMark | null): Problems {
  const fresh = since && since.page === PAGE_ID ? since : { page: PAGE_ID, toast: 0, api: 0, runtime: 0 }
  const toasts = toastHistory()
    .filter((t) => (t.id as number) > fresh.toast && (t.type === "error" || t.type === "warning"))
    .slice(-MAX)
    .map((t) => {
      const description = asText(t.description)
      return { type: t.type as "error" | "warning", title: asText(t.title), ...(description ? { description } : {}) }
    })
  const api = apiFailures(fresh.api)
    .slice(-MAX)
    .map(({ method, path, status, code, message, fields }) => ({ method, path, status, code, message, ...(fields ? { fields } : {}) }))
  const runtime = RUNTIME.filter((r) => r.seq > fresh.runtime).map((r) => r.message).slice(-5)
  const save = document.querySelector("[data-agent-save]")?.getAttribute("data-agent-save") ?? undefined
  const problems: Problems = {
    blocking: false,
    fields: fieldErrors(),
    alerts: alerts(),
    states: states(),
    toasts,
    api,
    runtime,
    dialogs: dialogs(),
    ...(save ? { save } : {}),
  }
  problems.blocking =
    problems.fields.length > 0 ||
    problems.states.length > 0 ||
    problems.alerts.some((a) => a.tone === "error") ||
    problems.toasts.some((t) => t.type === "error") ||
    problems.api.some((a) => a.method !== "GET") ||
    problems.runtime.length > 0 ||
    save === "error"
  return problems
}

/** True when nothing worth reporting is in it. */
export function noProblems(p: Problems): boolean {
  return (
    !p.blocking &&
    !p.alerts.length &&
    !p.toasts.length &&
    !p.api.length &&
    !p.dialogs.length
  )
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function busy(): boolean {
  const save = document.querySelector("[data-agent-save]")?.getAttribute("data-agent-save")
  if (save === "saving" || save === "pending") return true
  for (const el of document.querySelectorAll('[aria-busy="true"]')) if (shown(el)) return true
  return false
}

/** Wait (up to settleMs) for saving and loading to finish, then read what went wrong since the mark. */
export async function problemsAfter(since: ProblemMark | null, settleMs = 0): Promise<Problems> {
  const until = Date.now() + Math.min(Math.max(settleMs, 0), 6000)
  while (Date.now() < until && busy()) await sleep(100)
  return readProblems(since)
}
