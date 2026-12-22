import { Check, ChevronsUpDown, X } from "lucide-react"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/** Compact searchable multi-select for toolbar filters (not bound to a form). */
export function MultiSelectFilter({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string
  options: { value: string; label: string }[]
  value: string[]
  onChange: (next: string[]) => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const selected = options.filter((o) => value.includes(o.value))
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} aria-label={`${label}: ${selected.length ? selected.map((s) => s.label).join(", ") : "all"}`} className={cn("justify-between bg-card font-normal", className)}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="text-muted-foreground">{label}</span>
            {selected.length === 0 ? (
              <span>All</span>
            ) : selected.length === 1 ? (
              <span className="truncate">{selected[0].label}</span>
            ) : (
              <Badge className="h-5 rounded-full px-1.5 tabular">{selected.length}</Badge>
            )}
          </span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder={`Search ${label.toLowerCase()}…`} />
          <CommandList>
            <CommandEmpty>No matches</CommandEmpty>
            <CommandGroup>
              {options.map((o) => {
                const on = value.includes(o.value)
                return (
                  <CommandItem key={o.value} value={o.label} onSelect={() => toggle(o.value)}>
                    <span className={cn("grid size-4 place-items-center rounded-sm border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                      {on && <Check className="size-3" />}
                    </span>
                    {o.label}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
          {value.length > 0 && (
            <div className="border-t p-1">
              <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange([])}>
                <X /> Clear {label.toLowerCase()}
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
