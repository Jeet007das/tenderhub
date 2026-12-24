// What the agent can click on the page: visible, enabled buttons, tabs, links, switches and menu items, named the way
// a person reads them (their accessible name). The chat window, toasts and the agent's own UI are never included,
// links to other sites are refused, and nothing here reads what is typed into fields.

/** Elements a person can click. */
const CLICKABLE = [
  "button",
  "a[href]",
  "summary",
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="submit"]',
  'input[type="button"]',
  '[role="button"]',
  '[role="tab"]',
  '[role="link"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="treeitem"]',
].join(",")

/** Never offered or clicked: the chat window (floating or full page), toasts and the agent's own banner. */
export const AGENT_SKIP = "[data-agent-overlay],[data-agent-chat],[data-sonner-toaster],[data-agent-ui]"

export type ControlRole =
  | "button"
  | "link"
  | "tab"
  | "switch"
  | "checkbox"
  | "radio"
  | "menuitem"
  | "option"
  | "treeitem"

export interface PageControl {
  role: ControlRole
  name: string
  /** tab/option: selected; switch/checkbox/radio/toggle buttons: on or off. */
  state?: "selected" | "on" | "off"
  /** Links: the in-app path they open. */
  href?: string
  /** How many controls share this role and name (click picks one with nth). */
  count?: number
}

const clip = (s: string | null | undefined, n = 80) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n)

function visible(el: Element): boolean {
  const h = el as HTMLElement
  if (typeof h.checkVisibility === "function") return h.checkVisibility()
  return el.getClientRects().length > 0
}

function disabled(el: Element): boolean {
  return (
    (el as HTMLButtonElement).disabled === true ||
    el.getAttribute("aria-disabled") === "true" ||
    el.closest("fieldset[disabled]") !== null
  )
}

export function roleOf(el: Element): ControlRole {
  const explicit = el.getAttribute("role")
  if (explicit) {
    if (explicit.startsWith("menuitem")) return "menuitem"
    if (["button", "link", "tab", "switch", "checkbox", "radio", "option", "treeitem"].includes(explicit)) {
      return explicit as ControlRole
    }
  }
  const tag = el.tagName.toLowerCase()
  if (tag === "a") return "link"
  if (tag === "input") {
    const type = (el as HTMLInputElement).type
    if (type === "checkbox") return "checkbox"
    if (type === "radio") return "radio"
  }
  return "button"
}

/** The accessible name, roughly as a screen reader computes it. */
export function nameOf(el: Element): string {
  const aria = el.getAttribute("aria-label")
  if (aria?.trim()) return clip(aria)
  const labelledBy = el.getAttribute("aria-labelledby")
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
    if (text.trim()) return clip(text)
  }
  if (el instanceof HTMLInputElement) {
    if (el.type === "submit" || el.type === "button") return clip(el.value)
    const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : el.closest("label")
    if (label?.textContent?.trim()) return clip(label.textContent.replace(/\*\s*$/, ""))
  }
  const text = clip(el.textContent)
  if (text) return text
  return clip(el.getAttribute("title"))
}

function stateOf(el: Element, role: ControlRole): PageControl["state"] {
  const selected = el.getAttribute("aria-selected")
  if (selected !== null) return selected === "true" ? "selected" : undefined
  const pressed = el.getAttribute("aria-pressed") ?? el.getAttribute("aria-checked")
  if (pressed !== null) return pressed === "true" ? "on" : "off"
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked ? "on" : "off"
  const dataState = el.getAttribute("data-state")
  if (dataState === "active" || dataState === "on" || dataState === "checked") return role === "tab" ? "selected" : "on"
  if (dataState === "inactive" || dataState === "off" || dataState === "unchecked") return role === "tab" ? undefined : "off"
  return undefined
}

/** A link's in-app path, "external" for another site, or undefined for a non-link. */
export function linkTarget(el: Element): string | undefined {
  const a = el.closest("a[href]") as HTMLAnchorElement | null
  if (!a) return undefined
  const raw = a.getAttribute("href") ?? ""
  if (raw.startsWith("#") || raw === "") return undefined
  try {
    const url = new URL(raw, window.location.href)
    if (url.origin !== window.location.origin) return "external"
    if (url.protocol !== "http:" && url.protocol !== "https:") return "external"
    return url.pathname + url.search
  } catch {
    return "external"
  }
}

function candidates(): Element[] {
  const out: Element[] = []
  for (const el of document.querySelectorAll(CLICKABLE)) {
    if (el.closest(AGENT_SKIP)) continue
    if (el instanceof HTMLInputElement && el.type === "file") continue
    // A control nested in another clickable one (an icon button inside a link card) is listed on its own.
    if (!visible(el) || disabled(el)) continue
    out.push(el)
  }
  return out
}

/** Clickable controls on screen now, de-duplicated by role and name, capped for the model's context. */
export function listControls(limit = 60): PageControl[] {
  const seen = new Map<string, PageControl>()
  for (const el of candidates()) {
    const name = nameOf(el)
    if (!name) continue
    const role = roleOf(el)
    const key = `${role}|${name.toLowerCase()}`
    const found = seen.get(key)
    if (found) {
      found.count = (found.count ?? 1) + 1
      continue
    }
    if (seen.size >= limit) continue
    const control: PageControl = { role, name }
    const state = stateOf(el, role)
    if (state) control.state = state
    const href = linkTarget(el)
    if (href) control.href = href
    seen.set(key, control)
  }
  return [...seen.values()]
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()

/** Roles that read the same to a person asking ("click the Drafts tab" may be a tab or a toggle button). */
function roleMatches(want: string | undefined, role: ControlRole): boolean {
  if (!want) return true
  const w = want.toLowerCase()
  if (w === role) return true
  if (w === "tab" || w === "toggle") return role === "tab" || role === "button" || role === "radio" || role === "option"
  if (w === "button") return role === "button" || role === "menuitem" || role === "tab"
  if (w === "switch" || w === "checkbox") return role === "switch" || role === "checkbox"
  if (w === "menuitem" || w === "menu item") return role === "menuitem" || role === "option"
  return false
}

export interface FoundControl {
  el: Element | null
  /** Controls that matched equally well. */
  matches: number
}

/** The control a person would mean by this role and name: exact name first, then starts-with, then contains. */
export function findControl(role: string | undefined, name: string, nth = 0): FoundControl {
  const want = norm(name)
  if (!want) return { el: null, matches: 0 }
  const pool = candidates().filter((el) => roleMatches(role, roleOf(el)))
  const named = pool.map((el) => ({ el, name: norm(nameOf(el)) })).filter((c) => c.name)
  for (const test of [
    (n: string) => n === want,
    (n: string) => n.startsWith(want),
    (n: string) => n.includes(want),
    (n: string) => want.includes(n) && n.length >= 3,
  ]) {
    const hits = named.filter((c) => test(c.name))
    if (hits.length) return { el: hits[Math.min(Math.max(nth, 0), hits.length - 1)].el, matches: hits.length }
  }
  return { el: null, matches: 0 }
}
