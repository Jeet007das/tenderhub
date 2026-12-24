// Free-text tags (Enter or comma adds, Backspace removes the last). Stores string[].
import { useId, useState, type ReactNode } from "react"
import { X } from "lucide-react"
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form"

import { Badge } from "@/components/ui/badge"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { cn } from "@/lib/utils"

export function TagsField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  placeholder = "Type and press Enter",
  max = 12,
  suggestions = [],
  disabled,
  className,
}: {
  control: Control<T>
  name: FieldPath<T>
  label: ReactNode
  description?: ReactNode
  placeholder?: string
  max?: number
  suggestions?: string[]
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState("")
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const tags: string[] = Array.isArray(field.value) ? field.value : []
        const add = (raw: string) => {
          const tag = raw.trim().replace(/,$/, "").toLowerCase()
          if (!tag || tags.includes(tag) || tags.length >= max) return
          field.onChange([...tags, tag])
        }
        const remove = (tag: string) => field.onChange(tags.filter((t) => t !== tag))
        const open = suggestions.filter((s) => !tags.includes(s)).slice(0, 6)
        return (
          <Field data-invalid={fieldState.invalid} className={className}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <div
              className={cn(
                "flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-input bg-transparent px-2 py-1.5 transition-colors dark:bg-input/30",
                "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
                disabled && "opacity-50",
              )}
            >
              {tags.map((t) => (
                <Badge key={t} variant="secondary" className="gap-1 pr-1">
                  {t}
                  <button
                    type="button"
                    onClick={() => remove(t)}
                    disabled={disabled}
                    aria-label={`Remove tag ${t}`}
                    className="rounded-sm opacity-60 hover:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              <input
                id={id}
                name={name}
                data-agent-field={name}
                data-agent-control="tags"
                ref={field.ref}
                value={draft}
                disabled={disabled}
                placeholder={tags.length ? "" : placeholder}
                aria-invalid={fieldState.invalid}
                onChange={(e) => {
                  const v = e.target.value
                  if (v.endsWith(",")) {
                    add(v)
                    setDraft("")
                  } else setDraft(v)
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    add(draft)
                    setDraft("")
                  } else if (e.key === "Backspace" && !draft && tags.length) {
                    remove(tags[tags.length - 1])
                  }
                }}
                onBlur={() => {
                  if (draft) add(draft)
                  setDraft("")
                  field.onBlur()
                }}
                className="min-w-32 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            {open.length > 0 && !disabled && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                Suggestions:
                {open.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => add(s)}
                    className="rounded-full border border-dashed px-2 py-0.5 hover:border-primary hover:text-primary"
                  >
                    + {s}
                  </button>
                ))}
              </div>
            )}
            {description && <FieldDescription>{description}</FieldDescription>}
            <FieldError errors={[fieldState.error]} />
          </Field>
        )
      }}
    />
  )
}
