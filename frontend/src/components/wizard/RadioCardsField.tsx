// A labelled radio group rendered as selectable cards. Bound to react-hook-form like the
// fields in @/components/forms/fields, so it has a real legend, name and aria-invalid.
import { useId, type ReactNode } from "react"
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form"

import { FieldDescription, FieldError, FieldLegend, FieldSet } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"

export interface RadioCardOption<V extends string | number = string> {
  value: V
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
  badge?: ReactNode
  disabled?: boolean
}

export function RadioCardsField<T extends FieldValues, V extends string | number = string>({
  control,
  name,
  label,
  description,
  options,
  columns = 2,
  disabled,
  className,
  onValueChange,
}: {
  control: Control<T>
  name: FieldPath<T>
  label: ReactNode
  description?: ReactNode
  options: RadioCardOption<V>[]
  columns?: 1 | 2 | 3 | 4 | 5
  disabled?: boolean
  className?: string
  onValueChange?: (value: V) => void
}) {
  const id = useId()
  const cols = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5" }[columns]
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FieldSet data-invalid={fieldState.invalid} className={className}>
          <FieldLegend variant="label">{label}</FieldLegend>
          {description && <FieldDescription>{description}</FieldDescription>}
          <RadioGroup
            name={name}
            data-agent-field={name}
            data-agent-control="radio"
            value={field.value == null ? "" : String(field.value)}
            onValueChange={(raw) => {
              const opt = options.find((o) => String(o.value) === raw)
              if (!opt) return
              field.onChange(opt.value)
              onValueChange?.(opt.value)
            }}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
            className={cn("grid gap-3", cols)}
          >
            {options.map((o) => {
              const itemId = `${id}-${o.value}`
              const checked = String(field.value) === String(o.value)
              return (
                <label
                  key={String(o.value)}
                  htmlFor={itemId}
                  className={cn(
                    "relative flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-3.5 transition-all",
                    "hover:border-primary/40 hover:bg-muted/30 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                    checked && "border-primary bg-primary/5 shadow-sm shadow-primary/10 hover:bg-primary/5",
                    (disabled || o.disabled) && "pointer-events-none opacity-60",
                  )}
                >
                  <RadioGroupItem id={itemId} value={String(o.value)} disabled={o.disabled} data-agent-option={String(o.value)} className="mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {o.icon && <span className={cn("text-muted-foreground", checked && "text-primary")}>{o.icon}</span>}
                      {o.label}
                      {o.badge}
                    </div>
                    {o.description && <p className="text-xs leading-relaxed text-muted-foreground">{o.description}</p>}
                  </div>
                </label>
              )
            })}
          </RadioGroup>
          <FieldError errors={[fieldState.error]} />
        </FieldSet>
      )}
    />
  )
}
