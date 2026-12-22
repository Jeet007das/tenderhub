import { useMemo, useState } from "react"

import { Icon } from "@/components/common/Icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

import { filterIcons } from "./utils"

export function IconPicker({
  value,
  onChange,
  disabled,
  label = "Choose icon",
}: {
  value: string
  onChange: (name: string) => void
  disabled?: boolean
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const results = useMemo(() => filterIcons(query), [query])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon" disabled={disabled} aria-label={`${label} (current: ${value})`}>
          <Icon name={value} />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-3" align="start">
        <Input autoFocus placeholder="Search 1,500+ icons…" value={query} onChange={(e) => setQuery(e.target.value)} className="mb-2" />
        <ScrollArea className="h-64">
          <div className="grid grid-cols-8 gap-1">
            {results.map((name) => (
              <button
                key={name}
                type="button"
                title={name}
                aria-label={name}
                onClick={() => {
                  onChange(name)
                  setOpen(false)
                }}
                className={cn(
                  "grid size-8 place-items-center rounded-md hover:bg-muted [&_svg]:size-4",
                  name === value && "bg-primary text-primary-foreground hover:bg-primary",
                )}
              >
                <Icon name={name} />
              </button>
            ))}
          </div>
          {results.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No icons match.</p>}
        </ScrollArea>
        <p className="mt-2 truncate font-mono text-[11px] text-muted-foreground">{value}</p>
      </PopoverContent>
    </Popover>
  )
}
