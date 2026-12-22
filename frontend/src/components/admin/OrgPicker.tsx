import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Building2, Check, ChevronsUpDown, Loader2 } from "lucide-react"
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { http } from "@/lib/api"
import type { OrgRef } from "@/lib/types"
import { cn } from "@/lib/utils"

import type { OrgLookup } from "./types"

function useOrgLookup(term: string, type?: string, enabled = true) {
  return useQuery({
    queryKey: ["organizations", "lookup", term, type ?? ""],
    queryFn: ({ signal }) => http.get<OrgLookup[]>("/organizations/lookup", { q: term, type }, signal),
    enabled,
    staleTime: 30_000,
  })
}

/** Server-searched organisation picker (GET /api/organizations/lookup). Value = org id or null. */
export function OrgPicker({
  value,
  onChange,
  initial,
  type,
  placeholder = "Search organisations…",
  invalid,
  id,
  className,
  allowClear,
}: {
  value: string | null | undefined
  onChange: (id: string | null, org: OrgLookup | null) => void
  initial?: OrgRef | OrgLookup | null
  type?: string
  placeholder?: string
  invalid?: boolean
  id?: string
  className?: string
  allowClear?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState("")
  const [picked, setPicked] = useState<OrgLookup | OrgRef | null>(initial ?? null)
  const lookup = useOrgLookup(term.trim(), type, open)
  const selected = value ? (picked && picked.id === value ? picked : initial && initial.id === value ? initial : null) : null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid}
          className={cn("h-9 w-full justify-between font-normal", className)}
        >
          <span className={cn("flex min-w-0 items-center gap-2 truncate", !selected && "text-muted-foreground")}>
            <Building2 className="size-4 shrink-0 opacity-60" />
            <span className="truncate">{selected?.name ?? (value ? "Selected organisation" : placeholder)}</span>
          </span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Type to search…" value={term} onValueChange={setTerm} />
          <CommandList>
            {lookup.isFetching && (
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> Searching…
              </div>
            )}
            <CommandEmpty>{lookup.isError ? "Couldn't load organisations." : "No organisation found."}</CommandEmpty>
            <CommandGroup>
              {allowClear && value && (
                <CommandItem
                  value="__clear__"
                  onSelect={() => {
                    onChange(null, null)
                    setOpen(false)
                  }}
                >
                  <span className="text-muted-foreground">Any organisation</span>
                </CommandItem>
              )}
              {lookup.data?.map((org) => (
                <CommandItem
                  key={org.id}
                  value={org.id}
                  onSelect={() => {
                    setPicked(org)
                    onChange(org.id, org)
                    setOpen(false)
                  }}
                >
                  <Check className={cn(org.id === value ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1 truncate">{org.name}</span>
                  <Badge variant="outline" className="capitalize">
                    {org.type}
                  </Badge>
                  {org.state_code && <span className="text-xs text-muted-foreground">{org.state_code}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function OrgPickerField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  initial,
  type,
}: {
  control: Control<T>
  name: FieldPath<T>
  label: string
  description?: string
  required?: boolean
  initial?: OrgRef | null
  type?: string
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`${name}-org`}>
            {label}
            {required && <span className="text-destructive" aria-hidden>*</span>}
          </FieldLabel>
          <OrgPicker
            id={`${name}-org`}
            value={field.value}
            onChange={(id) => field.onChange(id)}
            initial={initial}
            type={type}
            invalid={fieldState.invalid}
          />
          {description && <FieldDescription>{description}</FieldDescription>}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  )
}
