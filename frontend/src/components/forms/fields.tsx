// Form fields bound to react-hook-form. Every control has a real <label>, a stable id/name and
// aria-invalid, so screen readers, tests and the conversational form-assistant can all drive them.
import { useId, useMemo, useState, type ReactNode } from "react"
import { Check, ChevronsUpDown, X } from "lucide-react"
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

export interface Choice {
  value: string
  label: string
  hint?: string
}

interface Base<T extends FieldValues> {
  control: Control<T>
  name: FieldPath<T>
  label: ReactNode
  description?: ReactNode
  required?: boolean
  disabled?: boolean
  className?: string
}

function Label({ htmlFor, children, required }: { htmlFor: string; children: ReactNode; required?: boolean }) {
  return (
    <FieldLabel htmlFor={htmlFor}>
      {children}
      {required && <span className="text-destructive" aria-hidden>*</span>}
    </FieldLabel>
  )
}

export function TextField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  type = "text",
  placeholder,
  autoComplete,
  prefix,
  inputMode,
}: Base<T> & {
  type?: string
  placeholder?: string
  autoComplete?: string
  prefix?: ReactNode
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]
}) {
  const id = useId()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={className}>
          <Label htmlFor={id} required={required}>
            {label}
          </Label>
          <div className="relative">
            {prefix && (
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">
                {prefix}
              </span>
            )}
            <Input
              id={id}
              {...field}
              name={name}
              data-agent-field={name}
              data-agent-control="text"
              value={field.value ?? ""}
              type={type}
              placeholder={placeholder}
              autoComplete={autoComplete}
              inputMode={inputMode}
              disabled={disabled}
              aria-invalid={fieldState.invalid}
              aria-required={required}
              className={cn(prefix && "pl-8")}
            />
          </div>
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  )
}

/** Number input that stores a number (or null when empty), not a string. */
export function NumberField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  placeholder,
  prefix,
  suffix,
  step = "any",
  min,
  max,
}: Base<T> & { placeholder?: string; prefix?: ReactNode; suffix?: ReactNode; step?: string; min?: number; max?: number }) {
  const id = useId()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={className}>
          <Label htmlFor={id} required={required}>
            {label}
          </Label>
          <div className="relative">
            {prefix && (
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">
                {prefix}
              </span>
            )}
            <Input
              id={id}
              name={name}
              data-agent-field={name}
              data-agent-control="text"
              ref={field.ref}
              onBlur={field.onBlur}
              type="number"
              inputMode="decimal"
              step={step}
              min={min}
              max={max}
              value={field.value ?? ""}
              onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
              placeholder={placeholder}
              disabled={disabled}
              aria-invalid={fieldState.invalid}
              aria-required={required}
              className={cn("tabular", prefix && "pl-8", suffix && "pr-12")}
            />
            {suffix && (
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
                {suffix}
              </span>
            )}
          </div>
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  )
}

export function TextareaField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  placeholder,
  rows = 4,
}: Base<T> & { placeholder?: string; rows?: number }) {
  const id = useId()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={className}>
          <Label htmlFor={id} required={required}>
            {label}
          </Label>
          <Textarea
            id={id}
            {...field}
            name={name}
            data-agent-field={name}
            data-agent-control="text"
            value={field.value ?? ""}
            rows={rows}
            placeholder={placeholder}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
            aria-required={required}
          />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  )
}

/** Short fixed lists. Use ComboboxField when the list is long or should be searchable. */
export function SelectField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  options,
  placeholder = "Select…",
}: Base<T> & { options: Choice[]; placeholder?: string }) {
  const id = useId()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={className}>
          <Label htmlFor={id} required={required}>
            {label}
          </Label>
          <Select name={name} value={field.value ?? ""} onValueChange={field.onChange} disabled={disabled}>
            <SelectTrigger
              id={id}
              ref={field.ref}
              onBlur={field.onBlur}
              aria-invalid={fieldState.invalid}
              data-agent-field={name}
              data-agent-control="select"
              className="w-full"
            >
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value} data-agent-option={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  )
}

/** Searchable single select (WAI-ARIA combobox trigger + listbox). */
export function ComboboxField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  options,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No match.",
}: Base<T> & { options: Choice[]; placeholder?: string; searchPlaceholder?: string; emptyText?: string }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const selected = options.find((o) => o.value === field.value)
        return (
          <Field data-invalid={fieldState.invalid} className={className}>
            <Label htmlFor={id} required={required}>
              {label}
            </Label>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button
                  id={id}
                  ref={field.ref}
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={open}
                  aria-invalid={fieldState.invalid}
                  disabled={disabled}
                  name={name}
                  data-agent-field={name}
                  data-agent-control="combobox"
                  className="h-9 w-full justify-between font-normal"
                >
                  <span className={cn("truncate", !selected && "text-muted-foreground")}>
                    {selected?.label ?? placeholder}
                  </span>
                  <ChevronsUpDown className="opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
                <Command>
                  <CommandInput placeholder={searchPlaceholder} />
                  <CommandList>
                    <CommandEmpty>{emptyText}</CommandEmpty>
                    <CommandGroup>
                      {options.map((o) => (
                        <CommandItem
                          key={o.value}
                          value={`${o.label} ${o.value}`}
                          data-agent-option={o.value}
                          onSelect={() => {
                            field.onChange(o.value === field.value ? null : o.value)
                            setOpen(false)
                          }}
                        >
                          <Check className={cn(o.value === field.value ? "opacity-100" : "opacity-0")} />
                          <div className="min-w-0">
                            <p className="truncate">{o.label}</p>
                            {o.hint && <p className="truncate text-xs text-muted-foreground">{o.hint}</p>}
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {description && <FieldDescription>{description}</FieldDescription>}
            <FieldError errors={[fieldState.error]} />
          </Field>
        )
      }}
    />
  )
}

/** Searchable multi select that stores string[]. */
export function MultiComboboxField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  options,
  placeholder = "Select…",
}: Base<T> & { options: Choice[]; placeholder?: string }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options])
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const values: string[] = Array.isArray(field.value) ? field.value : []
        const toggle = (v: string) => field.onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v])
        return (
          <Field data-invalid={fieldState.invalid} className={className}>
            <Label htmlFor={id} required={required}>
              {label}
            </Label>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button
                  id={id}
                  ref={field.ref}
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={open}
                  aria-invalid={fieldState.invalid}
                  disabled={disabled}
                  name={name}
                  data-agent-field={name}
                  data-agent-control="multi"
                  className="h-auto min-h-9 w-full justify-between py-1.5 font-normal"
                >
                  <span className="flex flex-wrap gap-1">
                    {values.length === 0 && <span className="text-muted-foreground">{placeholder}</span>}
                    {values.map((v) => (
                      <Badge key={v} variant="secondary" className="gap-1">
                        {byValue.get(v)?.label ?? v}
                        <span
                          role="button"
                          tabIndex={-1}
                          aria-label={`Remove ${byValue.get(v)?.label ?? v}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            toggle(v)
                          }}
                        >
                          <X className="size-3" />
                        </span>
                      </Badge>
                    ))}
                  </span>
                  <ChevronsUpDown className="opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search…" />
                  <CommandList>
                    <CommandEmpty>No match.</CommandEmpty>
                    <CommandGroup>
                      {options.map((o) => (
                        <CommandItem key={o.value} value={`${o.label} ${o.value}`} data-agent-option={o.value} onSelect={() => toggle(o.value)}>
                          <Check className={cn(values.includes(o.value) ? "opacity-100" : "opacity-0")} />
                          {o.label}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {description && <FieldDescription>{description}</FieldDescription>}
            <FieldError errors={[fieldState.error]} />
          </Field>
        )
      }}
    />
  )
}

/** Date-time stored as an ISO string (UTC); edited in the browser's local time. */
export function DateTimeField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  dateOnly,
}: Base<T> & { dateOnly?: boolean }) {
  const id = useId()
  const toLocal = (iso?: string | null) => {
    if (!iso) return ""
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ""
    const pad = (n: number) => String(n).padStart(2, "0")
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    return dateOnly ? date : `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={className}>
          <Label htmlFor={id} required={required}>
            {label}
          </Label>
          <Input
            id={id}
            name={name}
            data-agent-field={name}
            data-agent-control={dateOnly ? "date" : "datetime"}
            ref={field.ref}
            onBlur={field.onBlur}
            type={dateOnly ? "date" : "datetime-local"}
            value={toLocal(field.value)}
            onChange={(e) => field.onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
            aria-required={required}
          />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  )
}

export function SwitchField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  className,
}: Base<T>) {
  const id = useId()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field orientation="horizontal" className={cn("rounded-lg border p-3", className)}>
          <FieldContent>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            {description && <FieldDescription>{description}</FieldDescription>}
          </FieldContent>
          <Switch
            id={id}
            name={name}
            data-agent-field={name}
            data-agent-control="switch"
            ref={field.ref}
            checked={Boolean(field.value)}
            onCheckedChange={field.onChange}
            disabled={disabled}
          />
        </Field>
      )}
    />
  )
}

export function CheckboxField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  className,
}: Base<T>) {
  const id = useId()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field orientation="horizontal" data-invalid={fieldState.invalid} className={className}>
          <Checkbox
            id={id}
            name={name}
            data-agent-field={name}
            data-agent-control="checkbox"
            ref={field.ref}
            checked={Boolean(field.value)}
            onCheckedChange={(v) => field.onChange(v === true)}
            disabled={disabled}
            aria-invalid={fieldState.invalid}
          />
          <FieldContent>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            {description && <FieldDescription>{description}</FieldDescription>}
            <FieldError errors={[fieldState.error]} />
          </FieldContent>
        </Field>
      )}
    />
  )
}
