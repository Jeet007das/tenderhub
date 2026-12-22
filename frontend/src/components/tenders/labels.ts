import { titleCase } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import type { Enums } from "@/lib/types"

/** Enum label with a readable fallback ("open_tender" → "Open Tender") while /meta/enums loads or lacks the value. */
export function useEnumLabel() {
  const { enumLabel } = useLabels()
  return (group: keyof Enums, value: string | null | undefined): string => {
    if (!value) return "—"
    const label = enumLabel(group, value)
    return label && label !== value ? label : titleCase(value)
  }
}
