import { http } from "@/lib/api"
import { formatDate, formatDateTime, formatNumber } from "@/lib/format"
import type { BoqItem } from "@/lib/types"

export function boqTotals(items: BoqItem[]) {
  let subtotal = 0
  let gst = 0
  for (const i of items) {
    const amount = i.amount ?? i.quantity * i.estimated_rate
    subtotal += amount
    gst += (amount * (i.gst_pct ?? 0)) / 100
  }
  return { subtotal, gst, total: subtotal + gst }
}

/** Fetches a short-lived signed URL and opens it in a new tab. */
export async function openDocument(documentId: string) {
  const { url } = await http.get<{ url: string; expires_in: number }>(`/documents/${documentId}/url`)
  window.open(url, "_blank", "noopener,noreferrer")
}

const ISO = /^\d{4}-\d{2}-\d{2}(T|$)/

export function formatChangeValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—"
  if (typeof v === "boolean") return v ? "Yes" : "No"
  if (typeof v === "number") return formatNumber(v)
  if (typeof v === "string" && ISO.test(v)) return v.length > 10 ? formatDateTime(v) : formatDate(v)
  if (Array.isArray(v)) return v.map(formatChangeValue).join(", ")
  if (typeof v === "object") return JSON.stringify(v)
  return String(v)
}
