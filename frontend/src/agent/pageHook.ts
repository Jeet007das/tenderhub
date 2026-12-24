// The page side of the UI agent's browser executor. Playwright MCP, attached to the admin's own Chrome tab through
// the Playwright Extension, calls window.__tenderhubAgent with browser_evaluate. The hook tells Playwright which
// element to type into or click (as a selector unique to that element right now), moves the page with TenderHub's own
// router (no reload, so the chat keeps streaming), and reports the page's own form state afterwards.
//
// Playwright does the typing and clicking. Only `act` changes the page by itself: it runs an in-page app action, the
// fallback when Playwright can't reach a control. A press works with a real click: armPress() arms a one-shot capture
// listener, Playwright clicks the button, and the listener runs the page's registered action instead of the button's
// own handler (the same function), so the result comes back structured. Nothing here logs values.
import type { AgentActionResult, AgentFieldSpec, AgentPageState } from "@/lib/types"

import { findControl, linkTarget, listControls, nameOf, roleOf } from "./controls"
import { INVALID, normalize, ordered, pageState, runAction } from "./executor"
import { markProblems, problemsAfter, watchRuntimeErrors, type ProblemMark } from "./problems"
import { agentRegistry } from "./registry"
import { runManifest } from "./runtime"
import { tabId } from "./tab"

/** 2: generic clicks (armClick) and problems (mark, problems). */
export const HOOK_VERSION = 2

type Control = "text" | "datetime" | "date" | "select" | "combobox" | "multi" | "switch" | "checkbox" | "radio" | "tags"

export interface FieldTarget {
  name: string
  label: string
  control: Control | "missing"
  /** Selector for the control, unique to it right now. */
  target?: string
  /** Text-like controls: what to type (the format the control takes, e.g. local "2027-01-15T17:00"). */
  text?: string
  /** select, combobox, multi, radio: selectors of the options to click once the control is open. */
  pick?: string[]
  /** switch, checkbox: click once to flip it. */
  toggle?: boolean
  /** tags: tags to type, each followed by Enter. */
  tags?: string[]
  /** Already holds the wanted value. */
  done?: boolean
}

export interface FieldGroup {
  step: string | null
  /** The stepper button that shows this group's fields (null when they are on screen already). */
  target: string | null
  names: string[]
}

let tagged: Element[] = []
let counter = 0
let drivingTimer: ReturnType<typeof setTimeout> | null = null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const attr = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')

function visible(el: Element): boolean {
  if (typeof (el as HTMLElement).checkVisibility === "function") return (el as HTMLElement).checkVisibility()
  return el.getClientRects().length > 0
}

function firstVisible(selector: string): Element | null {
  for (const el of document.querySelectorAll(selector)) if (visible(el)) return el
  return null
}

/** Mark an element with a one-off token and return a selector for exactly it. */
function mark(el: Element): string {
  counter += 1
  const token = `t${counter}`
  el.setAttribute("data-agent-target", token)
  tagged.push(el)
  return `[data-agent-target="${token}"]`
}

function clearMarks(): void {
  for (const el of tagged) el.removeAttribute("data-agent-target")
  tagged = []
}

/** While Playwright acts, the floating chat lets clicks through (see index.css). Clears itself if not renewed. */
function driving(on: boolean): void {
  if (drivingTimer) clearTimeout(drivingTimer)
  drivingTimer = null
  if (on) {
    document.documentElement.setAttribute("data-agent-driving", "")
    drivingTimer = setTimeout(() => driving(false), 15000)
  } else {
    document.documentElement.removeAttribute("data-agent-driving")
  }
}

function specsOf(formId: string): Map<string, AgentFieldSpec> {
  return new Map((runManifest()?.forms.find((f) => f.id === formId)?.fields ?? []).map((f) => [f.name, f]))
}

function toLocalInput(value: unknown, dateOnly: boolean): string {
  if (value === null || value === undefined || value === "") return ""
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return dateOnly ? date : `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const lower = (v: unknown) => String(v).trim().toLowerCase()

/** Does the form's value equal what the agent wanted (after the same normalising the in-page executor does)? */
export function sameValue(spec: AgentFieldSpec | undefined, current: unknown, want: unknown): boolean {
  const empty = (v: unknown) => v === null || v === undefined || v === ""
  if (empty(current) && empty(want)) return true
  switch (spec?.type) {
    case "date":
    case "datetime": {
      if (empty(current) || empty(want)) return false
      const a = new Date(String(current)).getTime()
      const b = new Date(String(want)).getTime()
      return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 60_000
    }
    case "number":
    case "integer":
      return !empty(current) && Number(current) === Number(want)
    case "boolean":
      return Boolean(current) === Boolean(want)
    case "string[]": {
      const a = (Array.isArray(current) ? current : []).map(lower).sort()
      const b = (Array.isArray(want) ? want : []).map(lower).sort()
      return a.length === b.length && a.every((v, i) => v === b[i])
    }
    default:
      return String(current ?? "").trim() === String(want ?? "").trim()
  }
}

function optionSelector(value: unknown, within?: string): string {
  const option = `[data-agent-option="${attr(String(value))}"]`
  return within ? `${within} ${option}` : `[role="option"]${option}`
}

async function wantedValues(formId: string, values: Record<string, unknown>) {
  const handle = await agentRegistry.waitForForm(formId, 8000)
  const specs = specsOf(formId)
  const wanted = new Map<string, unknown>()
  const skipped: Record<string, string> = {}
  if (!handle) return { handle, specs, wanted, skipped }
  for (const key of ordered(Object.keys(values), handle.dependsOn)) {
    if (!handle.fields.includes(key)) {
      skipped[key] = "not a field the agent can set"
      continue
    }
    const value = normalize(specs.get(key), values[key])
    if (value === INVALID) skipped[key] = "couldn't read the value"
    else wanted.set(key, value)
  }
  return { handle, specs, wanted, skipped }
}

/** The fields to fill, grouped by the wizard step that shows them, in dependency order (a state before its district). */
async function groups(formId: string, values: Record<string, unknown>) {
  driving(true)
  clearMarks()
  const { handle, specs, wanted, skipped } = await wantedValues(formId, values)
  if (!handle) return { ok: false, error: "form_not_found", message: `The form "${formId}" isn't on this page.` }
  const current = handle.step?.() ?? null
  const out: FieldGroup[] = []
  for (const name of wanted.keys()) {
    const step = specs.get(name)?.step ?? null
    let group = out.find((g) => g.step === step)
    if (!group) {
      let target: string | null = null
      if (step && step !== current) {
        const button = firstVisible(`[data-agent-action~="tender.goto_step"][data-agent-key="${attr(step)}"]`)
        if (button) target = mark(button)
      }
      group = { step, target, names: [] }
      out.push(group)
    }
    group.names.push(name)
  }
  // The step on screen first: no click needed for it.
  out.sort((a, b) => Number(a.step !== current) - Number(b.step !== current))
  return { ok: true, current_step: current, groups: out, skipped }
}

/** Where each wanted field's control is now, and what Playwright should do with it. */
async function targets(formId: string, values: Record<string, unknown>) {
  driving(true)
  const { handle, specs, wanted } = await wantedValues(formId, values)
  if (!handle) return { ok: false, error: "form_not_found", fields: [] }
  const now = handle.getValues()
  const fields: FieldTarget[] = []
  for (const [name, want] of wanted) {
    const spec = specs.get(name)
    const label = spec?.label ?? name
    let el: Element | null = null
    for (let waited = 0; !el && waited <= 1500; waited += 150) {
      el = firstVisible(`[data-agent-field="${attr(name)}"]`)
      if (!el) await sleep(150)
    }
    if (!el) {
      fields.push({ name, label, control: "missing" })
      continue
    }
    const control = (el.getAttribute("data-agent-control") ?? "text") as Control
    if (sameValue(spec, now[name], want)) {
      fields.push({ name, label, control, done: true })
      continue
    }
    const target = mark(el)
    const field: FieldTarget = { name, label, control, target }
    switch (control) {
      case "text":
        field.text = want === null || want === undefined ? "" : String(want)
        break
      case "datetime":
      case "date":
        field.text = toLocalInput(want, control === "date")
        break
      case "select":
      case "combobox":
        if (want === null || want === undefined || want === "") field.control = "missing" // clearing: not by clicks
        else field.pick = [optionSelector(want)]
        break
      case "radio":
        field.pick = [optionSelector(want, target)]
        break
      case "multi": {
        const have = new Set((Array.isArray(now[name]) ? (now[name] as unknown[]) : []).map(String))
        const list = Array.isArray(want) ? want.map(String) : []
        if ([...have].some((v) => !list.includes(v))) field.control = "missing" // removing chips: not by clicks
        else field.pick = list.filter((v) => !have.has(v)).map((v) => optionSelector(v))
        break
      }
      case "switch":
      case "checkbox":
        field.toggle = Boolean(now[name]) !== Boolean(want)
        break
      case "tags": {
        const have = new Set((Array.isArray(now[name]) ? (now[name] as unknown[]) : []).map(lower))
        const list = Array.isArray(want) ? want.map(lower) : []
        if ([...have].some((v) => !list.includes(v))) field.control = "missing"
        else field.tags = list.filter((v) => !have.has(v))
        break
      }
    }
    fields.push(field)
  }
  return { ok: true, step: handle.step?.() ?? null, fields }
}

/** After Playwright's typing and clicks: which fields now hold the wanted value, and what the form's checks say. */
async function settle(formId: string, values: Record<string, unknown>) {
  const { handle, specs, wanted, skipped } = await wantedValues(formId, values)
  if (!handle) return { ok: false, error: "form_not_found", set: [], mismatched: [], errors: {}, skipped, page: pageState() }
  const names = [...wanted.keys()]
  await handle.validate(names)
  await sleep(50)
  // A form that saves by itself saves now, so a value the server refuses shows up in this step.
  if (names.length && handle.autosaves() && handle.save) await handle.save()
  const now = handle.getValues()
  const set = names.filter((n) => sameValue(specs.get(n), now[n], wanted.get(n)))
  const mismatched = names.filter((n) => !set.includes(n))
  const all = handle.errors()
  const errors = Object.fromEntries(Object.entries(all).filter(([k]) => names.includes(k)))
  return { ok: true, set, mismatched, errors, skipped, page: pageState() }
}

// ---- presses: a real click, the page's registered action ----------------------------------------------------------
interface Armed {
  actionId: string
  args: Record<string, unknown>
  key: string | null
  result: Promise<AgentActionResult> | null
}

let armed: Armed | null = null

function onClickCapture(e: MouseEvent): void {
  if (!armed || armed.result) return
  const el = (e.target as Element | null)?.closest?.("[data-agent-action]")
  if (!el) return
  const ids = (el.getAttribute("data-agent-action") ?? "").split(/\s+/)
  if (!ids.includes(armed.actionId)) return
  const key = el.getAttribute("data-agent-key")
  if (armed.key && key && key !== armed.key) return
  e.preventDefault()
  e.stopImmediatePropagation()
  armed.result = runAction("press", { action_id: armed.actionId, args: armed.args })
}

function armPress(actionId: string, args: Record<string, unknown> = {}): { target: string | null } {
  driving(true)
  clearMarks()
  const keyArg = args.key ?? args.step
  const key = typeof keyArg === "string" && keyArg ? keyArg : null
  armed = { actionId, args, key, result: null }
  let selector = `[data-agent-action~="${attr(actionId)}"]`
  if (key) selector += `[data-agent-key="${attr(key)}"]`
  let el = firstVisible(selector)
  if (!el && key) el = firstVisible(`[data-agent-action~="${attr(actionId)}"]:not([data-agent-key])`)
  if (!el || (el as HTMLButtonElement).disabled) return { target: null }
  el.scrollIntoView({ block: "center" })
  return { target: mark(el) }
}

/** The armed press's result once the click reached it, or null when no click did within the time. */
async function pressResult(timeoutMs = 20000): Promise<AgentActionResult | null> {
  const started = Date.now()
  while (armed && !armed.result && Date.now() - started < Math.min(timeoutMs, 2000)) await sleep(50)
  const pending = armed?.result ?? null
  armed = null
  if (!pending) return null
  return Promise.race([
    pending,
    sleep(timeoutMs).then(() => ({ ok: false, error: "timeout", message: "The action took too long.", page: pageState() })),
  ])
}

function disarm(): void {
  armed = null
}

// ---- generic clicks: any visible button, tab, link, switch or menu item, by name ------------------------------------
async function armClick(role: string | null, name: string, nth = 0) {
  driving(true)
  clearMarks()
  let found = findControl(role ?? undefined, name, nth)
  for (let waited = 0; !found.el && waited < 1500; waited += 150) {
    await sleep(150)
    found = findControl(role ?? undefined, name, nth)
  }
  if (!found.el) {
    return {
      target: null,
      error: "no_match",
      message: `There's no ${role ?? "button or link"} named "${name}" on this page.`,
      controls: listControls(40),
    }
  }
  if (linkTarget(found.el) === "external") {
    return { target: null, error: "not_allowed", message: "That link leaves TenderHub, so the agent won't follow it." }
  }
  ;(found.el as HTMLElement).scrollIntoView?.({ block: "center" })
  return { target: mark(found.el), clicked: { role: roleOf(found.el), name: nameOf(found.el) }, matches: found.matches }
}

function problems(since: ProblemMark | null, opts?: { settleMs?: number }) {
  return problemsAfter(since, opts?.settleMs ?? 0)
}

// ---- install --------------------------------------------------------------------------------------------------------
export interface TenderHubAgentHook {
  version: number
  tabId: () => string
  page: () => AgentPageState
  act: (name: string, args: Record<string, unknown>) => Promise<AgentActionResult>
  groups: typeof groups
  targets: typeof targets
  settle: typeof settle
  armPress: typeof armPress
  pressResult: typeof pressResult
  disarm: typeof disarm
  armClick: typeof armClick
  mark: typeof markProblems
  problems: typeof problems
  driving: typeof driving
}

declare global {
  interface Window {
    __tenderhubAgent?: TenderHubAgentHook
  }
}

/** Expose the hook while the agent is available to this user; the returned function removes it. */
export function installPageHook(): () => void {
  const hook: TenderHubAgentHook = {
    version: HOOK_VERSION,
    tabId,
    page: pageState,
    act: async (name, args) => {
      driving(true)
      return runAction(name, args ?? {})
    },
    groups,
    targets,
    settle,
    armPress,
    pressResult,
    disarm,
    armClick,
    mark: markProblems,
    problems,
    driving,
  }
  window.__tenderhubAgent = hook
  document.addEventListener("click", onClickCapture, true)
  const stopWatching = watchRuntimeErrors()
  return () => {
    if (window.__tenderhubAgent === hook) delete window.__tenderhubAgent
    document.removeEventListener("click", onClickCapture, true)
    stopWatching()
    armed = null
    driving(false)
    clearMarks()
  }
}
