import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { FileText, Search } from "lucide-react"
import { useNavigate } from "react-router"

import { Icon } from "@/components/common/Icon"
import { Button } from "@/components/ui/button"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useNavigation } from "@/lib/queries"

interface Suggestion {
  id: string
  reference_no: string
  title: string
  state_code: string
}

/** ⌘K: jump to any page you can access, or to a tender by title or reference number. */
export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const navigate = useNavigate()
  const { can } = useAuth()
  const nav = useNavigation()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const term = query.trim()
  const suggestions = useQuery({
    queryKey: ["tenders", "suggest", term],
    queryFn: ({ signal }) => http.get<Suggestion[]>("/tenders/suggest", { q: term }, signal),
    enabled: open && term.length >= 2 && can("tender.view"),
    staleTime: 30_000,
  })

  const go = (path: string) => {
    setOpen(false)
    setQuery("")
    navigate(path)
  }

  return (
    <>
      <Button
        variant="outline"
        className="h-9 w-full max-w-sm justify-start gap-2 rounded-lg bg-muted/40 text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Search />
        <span className="flex-1 text-left">Search tenders, pages…</span>
        <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search" description="Search tenders and pages">
        <CommandInput placeholder="Type a tender title, reference no. or page…" value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          {suggestions.data && suggestions.data.length > 0 && (
            <CommandGroup heading="Tenders">
              {suggestions.data.map((s) => (
                <CommandItem key={s.id} value={`${s.reference_no} ${s.title}`} onSelect={() => go(`/tenders/${s.id}`)}>
                  <FileText />
                  <div className="min-w-0">
                    <p className="truncate">{s.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.reference_no} · {s.state_code}
                    </p>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {term.length >= 2 && can("tender.view") && (
            <CommandGroup heading="Search">
              <CommandItem value={`search ${term}`} onSelect={() => go(`/tenders?q=${encodeURIComponent(term)}`)}>
                <Search /> Search all tenders for “{term}”
              </CommandItem>
            </CommandGroup>
          )}
          <CommandSeparator />
          {nav.data?.groups.map((group) => (
            <CommandGroup key={group.key} heading={group.label}>
              {group.items.map((item) => (
                <CommandItem key={item.key} value={`${group.label} ${item.label}`} onSelect={() => go(item.path)}>
                  <Icon name={item.icon} />
                  {item.label}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  )
}
