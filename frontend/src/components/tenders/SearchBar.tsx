import { useQuery } from "@tanstack/react-query"
import { FileText, Search, Sparkles, X } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { http } from "@/lib/api"
import { cn } from "@/lib/utils"

interface Suggestion {
  id: string
  reference_no: string
  title: string
  state_code: string
}

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return v
}

/** Big search input with type-ahead suggestions (GET /tenders/suggest) and an optional AI toggle. */
export function SearchBar({
  value,
  onSubmit,
  smart,
  onSmartChange,
  smartAvailable,
  className,
}: {
  value: string
  onSubmit: (q: string) => void
  smart?: boolean
  onSmartChange?: (on: boolean) => void
  smartAvailable?: boolean
  className?: string
}) {
  const navigate = useNavigate()
  const [text, setText] = useState(value)
  const [prev, setPrev] = useState(value)
  if (prev !== value) {
    setPrev(value)
    setText(value)
  }
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const listId = useId()
  const switchId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const term = useDebounced(text.trim())
  const suggest = useQuery({
    queryKey: ["tenders", "suggest", term],
    queryFn: ({ signal }) => http.get<Suggestion[]>("/tenders/suggest", { q: term }, signal),
    enabled: !smart && term.length >= 2 && open,
    staleTime: 60_000,
  })
  const items = open && !smart ? (suggest.data ?? []) : []

  const submit = () => {
    setOpen(false)
    onSubmit(text.trim())
  }

  return (
    <div className={cn("relative", className)}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          if (active >= 0 && items[active]) navigate(`/tenders/${items[active].id}`)
          else submit()
        }}
        className={cn(
          "flex items-center gap-2 rounded-2xl border bg-card/95 p-1.5 pl-4 shadow-lg shadow-primary/5 ring-primary/30 backdrop-blur transition focus-within:ring-2",
          smart && "border-primary/40 ring-1",
        )}
      >
        {smart ? <Sparkles className="size-5 shrink-0 text-primary" aria-hidden /> : <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
        <input
          ref={inputRef}
          type="search"
          aria-label={smart ? "Describe the tenders you need" : "Search tenders"}
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          placeholder={
            smart
              ? "Describe what you need, e.g. solar street lights for rural roads in Gujarat"
              : "Search by title, reference no., buyer or keyword"
          }
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
            setActive(-1)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!items.length) return
            if (e.key === "ArrowDown") {
              e.preventDefault()
              setActive((i) => (i + 1) % items.length)
            } else if (e.key === "ArrowUp") {
              e.preventDefault()
              setActive((i) => (i <= 0 ? items.length - 1 : i - 1))
            } else if (e.key === "Escape") setOpen(false)
          }}
          className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
        />
        {text && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Clear search"
            onClick={() => {
              setText("")
              onSubmit("")
              inputRef.current?.focus()
            }}
          >
            <X />
          </Button>
        )}
        {smartAvailable && onSmartChange && (
          <label
            htmlFor={switchId}
            className="hidden cursor-pointer items-center gap-2 rounded-xl border bg-muted/40 px-3 py-1.5 text-xs font-medium sm:flex"
          >
            <Sparkles className="size-3.5 text-primary" aria-hidden />
            Smart search
            <Switch id={switchId} checked={smart} onCheckedChange={onSmartChange} />
          </label>
        )}
        <Button type="submit" className="h-10 rounded-xl px-5">
          Search
        </Button>
      </form>
      {items.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-xl border bg-popover p-1 shadow-xl"
        >
          {items.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                navigate(`/tenders/${s.id}`)
              }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm",
                i === active && "bg-accent text-accent-foreground",
              )}
            >
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{s.reference_no}</span>
              <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] font-semibold">{s.state_code}</span>
            </li>
          ))}
        </ul>
      )}
      {smartAvailable && onSmartChange && (
        <div className="mt-2 flex items-center gap-2 text-xs sm:hidden">
          <Switch id={`${switchId}-m`} checked={smart} onCheckedChange={onSmartChange} />
          <label htmlFor={`${switchId}-m`}>Smart search (AI)</label>
        </div>
      )}
    </div>
  )
}
