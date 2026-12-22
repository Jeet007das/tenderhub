import { differenceInCalendarDays, format, formatDistanceToNowStrict, isValid, parseISO } from "date-fns"

import type { BidStatus, TenderStatus } from "./types"

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 })
const num = new Intl.NumberFormat("en-IN")

/** ₹12.5 Cr, ₹8.4 L, or ₹45,000. Indian units, because that is how buyers read tender values. */
export function formatINR(value: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—"
  const compact = opts.compact ?? true
  const abs = Math.abs(value)
  if (compact && abs >= 1e7) return `₹${trim(value / 1e7)} Cr`
  if (compact && abs >= 1e5) return `₹${trim(value / 1e5)} L`
  return inr.format(value)
}

function trim(n: number): string {
  return n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1).replace(/\.0$/, "") : n.toFixed(2).replace(/0$/, "").replace(/\.0$/, "")
}

export function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : num.format(value)
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  return value === null || value === undefined ? "—" : `${value.toFixed(digits)}%`
}

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  const d = typeof value === "string" ? parseISO(value) : value
  return isValid(d) ? d : null
}

export function formatDate(value: string | Date | null | undefined, pattern = "dd MMM yyyy"): string {
  const d = toDate(value)
  return d ? format(d, pattern) : "—"
}

export function formatDateTime(value: string | Date | null | undefined): string {
  return formatDate(value, "dd MMM yyyy, h:mm a")
}

export function fromNow(value: string | Date | null | undefined): string {
  const d = toDate(value)
  return d ? `${formatDistanceToNowStrict(d)} ${d.getTime() > Date.now() ? "from now" : "ago"}` : "—"
}

export function daysLeft(value: string | null | undefined): number | null {
  const d = toDate(value)
  return d ? differenceInCalendarDays(d, new Date()) : null
}

export function deadlineLabel(value: string | null | undefined): { text: string; tone: "danger" | "warning" | "ok" | "muted" } {
  const d = toDate(value)
  if (!d) return { text: "No deadline", tone: "muted" }
  const ms = d.getTime() - Date.now()
  if (ms <= 0) return { text: "Closed", tone: "muted" }
  const days = Math.floor(ms / 86_400_000)
  if (days === 0) {
    const hours = Math.max(1, Math.floor(ms / 3_600_000))
    return { text: `${hours}h left`, tone: "danger" }
  }
  if (days <= 3) return { text: `${days}d left`, tone: "danger" }
  if (days <= 7) return { text: `${days}d left`, tone: "warning" }
  return { text: `${days}d left`, tone: "ok" }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes && bytes !== 0) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?"
  const parts = name.trim().split(/\s+/)
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase()
}

export function titleCase(value: string | null | undefined): string {
  if (!value) return ""
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
}

type Tone = "neutral" | "brand" | "success" | "warning" | "info" | "danger"

export const TENDER_STATUS: Record<TenderStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  published: { label: "Open", tone: "brand" },
  closed: { label: "Closed", tone: "warning" },
  under_evaluation: { label: "Under evaluation", tone: "info" },
  awarded: { label: "Awarded", tone: "success" },
  cancelled: { label: "Cancelled", tone: "danger" },
}

export const BID_STATUS: Record<BidStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Submitted", tone: "brand" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
  technically_qualified: { label: "Qualified", tone: "info" },
  disqualified: { label: "Disqualified", tone: "danger" },
  awarded: { label: "Won", tone: "success" },
  not_awarded: { label: "Not awarded", tone: "warning" },
}

export const TONE_CLASSES: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground border-transparent",
  brand: "bg-primary/10 text-primary border-primary/20",
  success: "bg-success/12 text-success border-success/25",
  warning: "bg-warning/15 text-warning-foreground border-warning/30 dark:text-warning",
  info: "bg-info/12 text-info border-info/25",
  danger: "bg-destructive/10 text-destructive border-destructive/20",
}
