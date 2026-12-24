// Runs the agent's app actions in this tab: navigate through the router, fill registered forms with their own
// validation, press registered actions, read the page, highlight a field. Every result carries the page state
// after the action, so the agent always knows where it is. Nothing here logs values.
import { markActivity } from "@/lib/idle"
import type { AgentActionName, AgentActionResult, AgentFieldSpec, AgentPageState, AgentRouteSpec } from "@/lib/types"

import { matchRoute } from "./catalog"
import { findControl, linkTarget, listControls, nameOf, roleOf } from "./controls"
import { markProblems, noProblems, problemsAfter, readProblems } from "./problems"
import { agentRegistry, type AgentFormHandle } from "./registry"
import { currentLocation, navigateTo, onLocation, runManifest } from "./runtime"

const MAX_TEXT = 300
export const INVALID = Symbol("invalid")

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function trimValue(value: unknown): unknown {
  if (typeof value === "string" && value.length > MAX_TEXT) return `${value.slice(0, MAX_TEXT)}…`
  if (Array.isArray(value) && value.length > 20) return [...value.slice(0, 20), `… ${value.length - 20} more`]
  return value
}

function formState(handle: AgentFormHandle) {
  const all = handle.getValues()
  const values: Record<string, unknown> = {}
  for (const name of handle.fields) if (name in all) values[name] = trimValue(all[name])
  return { id: handle.id, values, errors: handle.errors(), dirty: handle.dirty(), step: handle.step?.() }
}

/** Where the user is and what the agent can do here: forms, named actions, clickable controls, and anything wrong
 *  on screen right now. */
export function pageState(): AgentPageState {
  const { pathname, search } = currentLocation()
  const route = matchRoute(runManifest()?.routes ?? [], pathname)
  const data = agentRegistry.viewData()
  const browser = typeof document !== "undefined"
  const controls = browser ? listControls(40) : []
  const problems = browser ? readProblems(markProblems()) : null
  return {
    path: pathname + search,
    route_id: route?.id ?? null,
    title: route?.title ?? (browser ? document.title : ""),
    forms: agentRegistry.allForms().map(formState),
    actions: agentRegistry.actionIds(),
    ...(data ? { data } : {}),
    ...(controls.length ? { controls } : {}),
    ...(problems && !noProblems(problems) ? { problems } : {}),
  }
}

function waitForPath(pathname: string, timeoutMs: number): Promise<boolean> {
  if (currentLocation().pathname === pathname) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off()
      resolve(currentLocation().pathname === pathname)
    }, timeoutMs)
    const off = onLocation((loc) => {
      if (loc.pathname === pathname) {
        clearTimeout(timer)
        off()
        resolve(true)
      }
    })
  })
}

/** Apply query values onto params: a list becomes comma-separated; an empty value, null or false removes the key. */
function applyQuery(params: URLSearchParams, query: unknown): void {
  if (!query || typeof query !== "object") return
  for (const [key, raw] of Object.entries(query as Record<string, unknown>)) {
    const list = Array.isArray(raw) ? raw.map(String).filter(Boolean) : null
    if (raw === null || raw === undefined || raw === "" || raw === false || (list && !list.length)) params.delete(key)
    else params.set(key, list ? list.join(",") : String(raw))
  }
}

const fail = (error: string, message: string): AgentActionResult => ({ ok: false, error, message, page: pageState() })

/** "watchlist | mine | all" → ["watchlist", "mine", "all"]; free-text hints → null. */
export function hintChoices(hint: string): string[] | null {
  const parts = hint.split(" | ")
  if (parts.length < 2) return null
  const choices = parts.map((part) => /^[A-Za-z0-9_-]+/.exec(part.trim())?.[0] ?? "")
  return choices.every(Boolean) ? choices : null
}

/** A page that declares its URL options accepts only those, and only the listed values of a choice. A page
 *  silently ignores a value it doesn't know, so the agent would believe it had switched (say) the calendar to
 *  every tender when it still showed the watchlist. */
export function checkQuery(spec: AgentRouteSpec | null, search: string): string | null {
  if (!spec?.query || !search) return null
  const declared = spec.query
  for (const [key, value] of new URLSearchParams(search)) {
    const hint = declared[key]
    if (hint === undefined) {
      return `The ${spec.title} page has no "${key}" option. Its options: ${Object.keys(declared).join(", ")}.`
    }
    const choices = hintChoices(hint)
    if (choices && !choices.includes(value)) {
      return `"${value}" isn't a ${key} the ${spec.title} page knows. Use one of: ${choices.join(", ")}.`
    }
  }
  return null
}

async function navigate(args: Record<string, unknown>): Promise<AgentActionResult> {
  const routes = runManifest()?.routes ?? []
  let pathname: string
  let search = ""
  if (typeof args.path === "string" && args.path) {
    const [p, q] = args.path.split("?", 2)
    pathname = p || "/"
    search = q ? `?${q}` : ""
    if (!matchRoute(routes, pathname)) return fail("unknown_route", "That page isn't one the agent can open.")
  } else if (typeof args.route_id === "string") {
    const spec = routes.find((r) => r.id === args.route_id)
    if (!spec) return fail("unknown_route", `There is no page "${args.route_id}" for this user.`)
    const params = (args.params ?? {}) as Record<string, unknown>
    const missing: string[] = []
    pathname = spec.path.replace(/:([A-Za-z0-9_]+)/g, (_, key: string) => {
      const value = params[key]
      if (value === undefined || value === null || value === "") {
        missing.push(key)
        return `:${key}`
      }
      return encodeURIComponent(String(value))
    })
    if (missing.length) return fail("unknown_route", `Missing page parameter: ${missing.join(", ")}.`)
  } else {
    return fail("unknown_route", "Say which page to open (route_id or path).")
  }
  // On the same page the current filters and tabs stay, and the query changes only what it names (an empty value
  // removes a key); reset_query starts from a clean URL. Another page starts clean.
  const here = currentLocation()
  const params = new URLSearchParams(pathname === here.pathname && !args.reset_query ? here.search : "")
  for (const [key, value] of new URLSearchParams(search)) params.set(key, value)
  applyQuery(params, args.query)
  search = params.toString() ? `?${params}` : ""
  const problem = checkQuery(matchRoute(routes, pathname), search)
  if (problem) return fail("bad_query", problem)
  const target = pathname + search
  if (target === here.pathname + here.search) return { ok: true, path: target, route_id: matchRoute(routes, pathname)?.id ?? null, page: pageState() }

  if (!args.force) {
    const unsaved = agentRegistry.allForms().filter((f) => f.dirty() && !f.autosaves())
    if (unsaved.length && pathname !== here.pathname) {
      return fail("unsaved_changes", `The form on this page (${unsaved.map((f) => f.id).join(", ")}) has unsaved changes.`)
    }
  }
  if (!navigateTo(target)) return fail("not_allowed", "The page can't be moved right now.")
  await waitForPath(pathname, 3000)
  await sleep(250) // let a lazy page mount and register its forms
  // Several pages in one request: stay a moment on each so the user sees it.
  const dwell = Math.min(Math.max(Number(args.dwell_ms) || 0, 0), 4000)
  if (dwell) await sleep(dwell)
  return { ok: true, path: currentLocation().pathname + currentLocation().search, route_id: matchRoute(routes, pathname)?.id ?? null, page: pageState() }
}

export function normalize(spec: AgentFieldSpec | undefined, value: unknown): unknown {
  if (!spec) return value
  if (spec.type === "object[]") return normalizeRows(spec.name, value)
  switch (spec.type) {
    case "date":
    case "datetime": {
      if (value === null || value === undefined || value === "") return null
      const d = new Date(String(value))
      return Number.isNaN(d.getTime()) ? INVALID : d.toISOString()
    }
    case "number":
    case "integer": {
      if (value === null || value === undefined || value === "") return null
      const n = typeof value === "number" ? value : Number(String(value).replace(/[₹,\s]/g, ""))
      return Number.isFinite(n) ? n : INVALID
    }
    case "boolean": {
      if (typeof value === "boolean") return value
      const s = String(value).trim().toLowerCase()
      if (["true", "yes", "1", "on"].includes(s)) return true
      if (["false", "no", "0", "off"].includes(s)) return false
      return INVALID
    }
    case "string[]":
      if (Array.isArray(value)) return value.map(String).map((v) => v.trim()).filter(Boolean)
      if (typeof value === "string") return value.split(",").map((v) => v.trim()).filter(Boolean)
      return INVALID
    case "string":
    case "text":
    case "enum":
      if (value === null || value === undefined) return spec.type === "enum" ? null : ""
      return typeof value === "string" ? value : String(value)
    default:
      return value
  }
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s%]/g, ""))
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim())
const yes = (v: unknown) => v === true || ["true", "yes", "1", "mandatory", "required"].includes(str(v).toLowerCase())

/** Table rows (eligibility criteria, BOQ lines, covers) in the shape the wizard's own editors keep. */
export function normalizeRows(field: string, value: unknown): unknown {
  let rows = value
  if (typeof rows === "string") {
    try {
      rows = JSON.parse(rows)
    } catch {
      return INVALID
    }
  }
  if (!Array.isArray(rows)) return INVALID
  const items = rows.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
  switch (field) {
    case "eligibility":
      return items.map((r, i) => {
        const type = str(r.type).toLowerCase()
        return {
          id: str(r.id) || `agent-${Date.now().toString(36)}-${i}`,
          type: ["financial", "technical", "legal", "other"].includes(type) ? type : "other",
          description: str(r.description ?? r.text ?? r.requirement),
          mandatory: r.mandatory === undefined ? true : yes(r.mandatory),
        }
      })
    case "boq":
      return items.map((r, i) => ({
        line_no: i + 1,
        item_code: str(r.item_code) || null,
        description: str(r.description ?? r.item),
        unit: str(r.unit),
        quantity: num(r.quantity ?? r.qty),
        estimated_rate: num(r.estimated_rate ?? r.rate),
        gst_pct: num(r.gst_pct ?? r.gst) ?? 18,
      }))
    case "cover_details":
      return items.map((r, i) => ({ no: i + 1, name: str(r.name), doc_types: str(r.doc_types ?? r.documents).slice(0, 100) }))
    default:
      return items
  }
}

/** Parents before their dependants: a new state is set before its district. */
export function ordered(keys: string[], dependsOn: Record<string, string>): string[] {
  const out: string[] = []
  const visit = (key: string, seen: Set<string>) => {
    if (out.includes(key) || seen.has(key)) return
    seen.add(key)
    const parent = dependsOn[key]
    if (parent && keys.includes(parent)) visit(parent, seen)
    out.push(key)
  }
  keys.forEach((k) => visit(k, new Set()))
  return out
}

async function fillForm(args: Record<string, unknown>): Promise<AgentActionResult> {
  const formId = String(args.form_id ?? "")
  const values = (args.values ?? {}) as Record<string, unknown>
  const handle = await agentRegistry.waitForForm(formId, 8000)
  if (!handle) return fail("form_not_found", `The form "${formId}" isn't on this page.`)
  const specs = new Map((runManifest()?.forms.find((f) => f.id === formId)?.fields ?? []).map((f) => [f.name, f]))
  const set: string[] = []
  const skipped: Record<string, string> = {}
  for (const key of ordered(Object.keys(values), handle.dependsOn)) {
    if (!handle.fields.includes(key)) {
      skipped[key] = "not a field the agent can set"
      continue
    }
    const value = normalize(specs.get(key), values[key])
    if (value === INVALID) {
      skipped[key] = "couldn't read the value"
      continue
    }
    const before = handle.getValues()[key]
    handle.setValue(key, value)
    set.push(key)
    // A changed parent invalidates a dependant the agent isn't setting too (a new state clears the district),
    // as the page does when a person changes it.
    if (before !== value) {
      for (const [child, parent] of Object.entries(handle.dependsOn)) {
        if (parent === key && !(child in values)) handle.setValue(child, null)
      }
    }
  }
  if (set.length) handle.reveal?.(set)
  await handle.validate(set)
  await sleep(50)
  // A form that saves by itself saves now, so the server's answer (a refused value) is part of this step.
  if (set.length && handle.autosaves() && handle.save) await handle.save()
  const all = handle.errors()
  const errors = Object.fromEntries(Object.entries(all).filter(([k]) => set.includes(k) || set.some((s) => k.startsWith(`${s}.`))))
  return { ok: true, set, errors, skipped, page: pageState() }
}

/** A person's click, for in-page fallback: Radix menus and tabs react to pointer and mouse down, not to click(). */
export function personClick(el: Element): void {
  const opts = { bubbles: true, cancelable: true, button: 0 }
  const Pointer = typeof PointerEvent === "function" ? PointerEvent : MouseEvent
  ;(el as HTMLElement).scrollIntoView?.({ block: "center" })
  el.dispatchEvent(new Pointer("pointerdown", { ...opts, pointerType: "mouse" } as PointerEventInit))
  el.dispatchEvent(new MouseEvent("mousedown", opts))
  ;(el as HTMLElement).focus?.()
  el.dispatchEvent(new Pointer("pointerup", { ...opts, pointerType: "mouse" } as PointerEventInit))
  el.dispatchEvent(new MouseEvent("mouseup", opts))
  el.dispatchEvent(new MouseEvent("click", opts))
}

/** Click a visible button, tab, link, switch or menu item by its name (role narrows it down). */
async function click(args: Record<string, unknown>): Promise<AgentActionResult> {
  const name = String(args.name ?? "").trim()
  if (!name) return fail("bad_args", "Say which control to click, by its visible name.")
  const role = typeof args.role === "string" && args.role ? args.role : undefined
  const nth = Math.max(Number(args.nth) || 0, 0)
  let found = findControl(role, name, nth)
  for (let waited = 0; !found.el && waited < 1500; waited += 150) {
    await sleep(150)
    found = findControl(role, name, nth)
  }
  if (!found.el) {
    return {
      ...fail("no_match", `There's no ${role ?? "button or link"} named "${name}" on this page.`),
      controls: listControls(40),
    }
  }
  if (linkTarget(found.el) === "external") return fail("not_allowed", "That link leaves TenderHub, so the agent won't follow it.")
  const clicked = { role: roleOf(found.el), name: nameOf(found.el) }
  personClick(found.el)
  await sleep(350)
  const loc = currentLocation()
  return {
    ok: true,
    clicked,
    path: loc.pathname + loc.search,
    route_id: matchRoute(runManifest()?.routes ?? [], loc.pathname)?.id ?? null,
    ...(found.matches > 1 ? { message: `${found.matches} controls have that name; clicked number ${nth + 1}.` } : {}),
    page: pageState(),
  }
}

async function press(args: Record<string, unknown>): Promise<AgentActionResult> {
  const id = String(args.action_id ?? "")
  let handler = agentRegistry.action(id)
  for (let waited = 0; !handler && waited < 3000; waited += 100) {
    await sleep(100)
    handler = agentRegistry.action(id)
  }
  if (!handler) return fail("action_not_found", `"${id}" isn't available on this page.`)
  try {
    const outcome = await handler((args.args ?? {}) as Record<string, unknown>)
    await sleep(300)
    const loc = currentLocation()
    return {
      ok: outcome.ok,
      ...(outcome.ok ? {} : { error: "failed", message: outcome.message ?? "The action didn't complete." }),
      path: outcome.path ?? loc.pathname + loc.search,
      detail: outcome.detail,
      page: pageState(),
    }
  } catch (e) {
    return fail("failed", e instanceof Error ? e.message : "The action failed.")
  }
}

function highlight(args: Record<string, unknown>): AgentActionResult {
  if (typeof document !== "undefined") {
    let el: Element | null = null
    if (typeof args.field === "string" && args.field) el = document.querySelector(`[name="${CSS.escape(args.field)}"]`)
    if (!el && typeof args.text === "string" && args.text) {
      const needle = args.text.toLowerCase()
      el = [...document.querySelectorAll("label, h1, h2, h3, button, th")].find((n) => n.textContent?.toLowerCase().includes(needle)) ?? null
    }
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "smooth" })
      el.classList.add("agent-highlight")
      setTimeout(() => el?.classList.remove("agent-highlight"), 2200)
    }
  }
  return { ok: true, page: pageState() }
}

function dispatch(name: string, args: Record<string, unknown>): Promise<AgentActionResult> | AgentActionResult {
  switch (name) {
    case "navigate":
      return navigate(args)
    case "fill_form":
      return fillForm(args)
    case "press":
      return press(args)
    case "click":
      return click(args)
    case "read_view":
      return { ok: true, page: pageState() }
    case "highlight":
      return highlight(args)
    default:
      return fail("unknown_action", `Unknown app action "${name}".`)
  }
}

/** How long to wait for saving and loading to finish before reading what went wrong. */
const SETTLE_MS: Record<string, number> = { fill_form: 2500, press: 2500, click: 1500, navigate: 400 }

/** Run one app action from an `action` interrupt. The result says what went wrong during it, if anything. */
export async function runAction(name: AgentActionName | string, args: Record<string, unknown>): Promise<AgentActionResult> {
  // The agent works on the user's behalf: its steps keep the session from timing out as idle.
  markActivity()
  const since = typeof document === "undefined" ? null : markProblems()
  const result = await dispatch(name, args)
  if (since) {
    const problems = await problemsAfter(since, SETTLE_MS[name] ?? 0)
    if (!noProblems(problems)) result.problems = problems
  }
  return result
}
