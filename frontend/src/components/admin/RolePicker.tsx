import { useState } from "react"
import { Check, ChevronsUpDown, X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { Role } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Controlled multi-select of role keys (not tied to a form). Empty = "all roles". */
export function RolePicker({
  roles,
  value,
  onChange,
  emptyLabel = "All roles",
  disabled,
  size = "default",
  ariaLabel = "Restrict to roles",
}: {
  roles: Pick<Role, "key" | "name">[]
  value: string[]
  onChange: (keys: string[]) => void
  emptyLabel?: string
  disabled?: boolean
  size?: "default" | "sm"
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const name = (k: string) => roles.find((r) => r.key === k)?.name ?? k
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn("h-auto min-h-8 justify-between py-1 font-normal", size === "sm" ? "w-52 text-xs" : "w-full")}
        >
          <span className="flex flex-wrap gap-1">
            {value.length === 0 && <span className="text-muted-foreground">{emptyLabel}</span>}
            {value.map((k) => (
              <Badge key={k} variant="secondary" className="gap-1">
                {name(k)}
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label={`Remove ${name(k)}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle(k)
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
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search roles…" />
          <CommandList>
            <CommandEmpty>No role found.</CommandEmpty>
            <CommandGroup>
              {roles.map((r) => (
                <CommandItem key={r.key} value={`${r.name} ${r.key}`} onSelect={() => toggle(r.key)}>
                  <Check className={cn(value.includes(r.key) ? "opacity-100" : "opacity-0")} />
                  {r.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {value.length > 0 && (
          <div className="border-t p-1">
            <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => onChange([])}>
              Clear — allow {emptyLabel.toLowerCase()}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
