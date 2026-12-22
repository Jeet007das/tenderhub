// Pure helpers for the admin pages, kept out of component files so fast refresh works and tests stay simple.
import { iconNames } from "lucide-react/dynamic"

import type { Role } from "@/lib/types"

export type Obj = Record<string, unknown> | null | undefined

export function showValue(value: unknown): string {
  if (value === undefined) return ""
  if (value === null) return "null"
  if (typeof value === "string") return value
  return JSON.stringify(value, null, 2)
}

export interface DiffRow {
  key: string
  before: unknown
  after: unknown
  change: "added" | "removed" | "changed" | "same"
}

export function diffObjects(before: Obj, after: Obj): DiffRow[] {
  const keys = Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])).sort()
  return keys.map((key) => {
    const b = before?.[key]
    const a = after?.[key]
    const inB = before ? key in before : false
    const inA = after ? key in after : false
    const change: DiffRow["change"] =
      inA && !inB ? "added" : inB && !inA ? "removed" : JSON.stringify(a) === JSON.stringify(b) ? "same" : "changed"
    return { key, before: b, after: a, change }
  })
}

export type Draft = Record<string, Set<string>>

/** Permissions added/removed in the draft compared with the saved role. */
export function diffCount(role: Role, draft: Set<string> | undefined): number {
  if (!draft) return 0
  const saved = new Set(role.permissions)
  let n = 0
  for (const p of draft) if (!saved.has(p)) n++
  for (const p of saved) if (!draft.has(p)) n++
  return n
}

const POPULAR = [
  "layout-dashboard", "search", "map", "folder-kanban", "bookmark", "bell-ring", "calendar-days", "file-check", "scale",
  "chart-column", "trending-up", "sparkles", "library", "plug", "users", "shield-check", "key-round", "list-tree",
  "toggle-right", "building-2", "wrench", "bot", "scroll-text", "activity", "briefcase", "gavel", "landmark", "inbox",
]

/** Filter lucide icon names; popular icons first when there's no query. */
export function filterIcons(query: string, limit = 96): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...POPULAR, ...iconNames.filter((n) => !POPULAR.includes(n))].slice(0, limit)
  return iconNames.filter((n) => n.includes(q)).slice(0, limit)
}

/** Accepts `{tools: [...]}` or a bare array. */
export function parseImport(text: string): unknown[] {
  const raw = JSON.parse(text)
  const tools = Array.isArray(raw) ? raw : raw?.tools
  if (!Array.isArray(tools)) throw new Error('Expected an array of tools or {"tools": [...]}')
  return tools
}

/** Share of positive feedback, or null when nobody has rated anything. */
export function feedbackRatio(f: { up: number; down: number }): number | null {
  const n = f.up + f.down
  return n === 0 ? null : f.up / n
}

/** Latency buckets for colour: fast < 100 ms, ok < 500 ms, slow otherwise. */
export function latencyTone(ms: number | null): "success" | "warning" | "danger" | "neutral" {
  if (ms == null) return "neutral"
  if (ms < 100) return "success"
  if (ms < 500) return "warning"
  return "danger"
}

/** Colour an action by its verb: create/invite green, delete/revoke red, everything else neutral. */
export function actionTone(action: string): string {
  const verb = action.split(".").pop() ?? action
  if (/(create|invite|enable|promote|accept|register|publish|award)/.test(verb)) return "border-success/30 bg-success/10 text-success"
  if (/(delete|revoke|disable|suspend|cancel|reject|remove|reset)/.test(verb)) return "border-destructive/30 bg-destructive/10 text-destructive"
  if (/(login|logout|refresh)/.test(verb)) return "border-info/30 bg-info/10 text-info"
  return "bg-muted/60"
}
