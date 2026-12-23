import { Cpu } from "lucide-react"

import { PROVIDER_LABELS } from "@/components/admin/constants"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

import { useModels } from "./models"

/** Compact model selector for the composer toolbar. */
export function ModelPicker({ value, onChange, disabled }: { value: string | null; onChange: (key: string) => void; disabled?: boolean }) {
  const { data: models = [] } = useModels()
  if (!models.length) return null
  return (
    <Select value={value ?? undefined} onValueChange={onChange} disabled={disabled} name="model_key">
      <SelectTrigger size="sm" aria-label="Model" className="h-7 max-w-48 gap-1.5 border-none bg-muted/60 text-xs shadow-none">
        <Cpu className="size-3.5" />
        <SelectValue placeholder="Model" />
      </SelectTrigger>
      <SelectContent>
        {models.map((m) => (
          <SelectItem key={m.key} value={m.key} title={`${PROVIDER_LABELS[m.provider] ?? m.provider}${m.supports_tools ? "" : " · answers without tools"}`}>
            {m.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
