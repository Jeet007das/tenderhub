// Values and colours for the chat's charts (see ChatUi.tsx).
import { formatINR, formatNumber } from "@/lib/format"
import type { UiUnit } from "@/lib/types"

/** Categorical slots, light and dark steps of the same hues (validated as sets; order is the CVD safeguard). */
export const SERIES_COLORS: { light: string; dark: string }[] = [
  { light: "#257de0", dark: "#338ced" },
  { light: "#f47230", dark: "#e76624" },
  { light: "#00b894", dark: "#00a888" },
  { light: "#f2a600", dark: "#d28e05" },
  { light: "#ee7fac", dark: "#e24d8b" },
  { light: "#008a17", dark: "#0aac23" },
  { light: "#6a4ce2", dark: "#9887ef" },
  { light: "#ec4647", dark: "#eb6263" },
]

export function formatValue(value: unknown, unit: UiUnit = "number"): string {
  if (typeof value !== "number" || Number.isNaN(value)) return value == null ? "—" : String(value)
  switch (unit) {
    case "inr":
      return formatINR(value)
    case "pct":
      return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
    case "days":
      return `${formatNumber(Math.round(value))} days`
    default:
      return Number.isInteger(value) ? formatNumber(value) : formatNumber(Math.round(value * 100) / 100)
  }
}
