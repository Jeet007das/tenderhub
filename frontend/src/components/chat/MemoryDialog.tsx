// "Memory": what the assistant remembers about the signed-in user across chats. They can switch it off, add,
// edit and delete items, or forget everything. Opened from the assistant page and the quick assistant.
import { useState, type ReactNode } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Brain, Check, Pencil, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { ApiError, api, http } from "@/lib/api"
import { formatDate } from "@/lib/format"
import type { MemoryItem, MemoryState } from "@/lib/types"

const memoryKey = ["ai-memory"] as const
const MAX = 300

function problem(e: unknown, fallback: string) {
  toast.error(e instanceof ApiError ? e.message : fallback)
}

export function MemoryDialog({ trigger }: { trigger: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Brain className="size-5 text-primary" /> Memory
          </DialogTitle>
          <DialogDescription>
            What the assistant remembers about you in every chat. It picks up lasting facts you mention, such as your
            sectors, states or registrations. Change or delete anything here.
          </DialogDescription>
        </DialogHeader>
        {open && <MemoryManager />}
      </DialogContent>
    </Dialog>
  )
}

function MemoryManager() {
  const qc = useQueryClient()
  const memory = useQuery({ queryKey: memoryKey, queryFn: () => http.get<MemoryState>("/ai/memory") })
  const [draft, setDraft] = useState("")
  const refresh = () => qc.invalidateQueries({ queryKey: memoryKey })

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api<{ enabled: boolean }>("/ai/memory/settings", { method: "PUT", body: { enabled } }),
    onSuccess: ({ enabled }) => {
      qc.setQueryData<MemoryState>(memoryKey, (prev) => (prev ? { ...prev, enabled } : prev))
      toast.success(enabled ? "Memory is on" : "Memory is off. Saved items stay until you delete them.")
    },
    onError: (e) => problem(e, "Couldn't change the memory setting"),
  })
  const add = useMutation({
    mutationFn: (content: string) => http.post<MemoryItem>("/ai/memory", { content }),
    onSuccess: () => {
      setDraft("")
      void refresh()
    },
    onError: (e) => problem(e, "Couldn't save that"),
  })

  if (memory.isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    )
  }
  if (memory.isError || !memory.data) {
    return <p className="text-sm text-destructive">Couldn't load your memory. Try again.</p>
  }
  const { enabled, available, limit, items } = memory.data
  const full = items.length >= limit

  return (
    <>
      {!available && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          An administrator has turned memory off for TenderHub, so nothing is saved or used for now.
        </p>
      )}
      <label className="flex items-center justify-between gap-4 rounded-xl border bg-muted/30 px-3 py-2.5">
        <span>
          <span className="block text-sm font-medium">Remember things about me</span>
          <span className="block text-xs text-muted-foreground">
            {enabled ? "Used in all your chats, and updated as you chat." : "Off: nothing is saved or used."}
          </span>
        </span>
        <Switch
          checked={enabled}
          disabled={toggle.isPending}
          onCheckedChange={(value) => toggle.mutate(value)}
          aria-label="Remember things about me"
        />
      </label>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (draft.trim()) add.mutate(draft.trim())
        }}
      >
        <Input
          value={draft}
          maxLength={MAX}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add something, e.g. We are an MSE registered on GeM"
          aria-label="Something to remember"
          disabled={full}
        />
        <Button type="submit" disabled={!draft.trim() || add.isPending || full}>
          <Plus /> Add
        </Button>
      </form>

      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Nothing saved yet. Tell the assistant about your organisation, for example “We bid on road works in
            Maharashtra”, and it will remember for next time.
          </div>
        ) : (
          <ul className="space-y-1.5" aria-label="Saved memories">
            {items.map((item) => (
              <MemoryRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <span className="text-xs text-muted-foreground tabular">
          {items.length} of {limit} saved
        </span>
        {items.length > 0 && (
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
                <Trash2 /> Forget everything
              </Button>
            }
            title="Forget everything?"
            description="All saved memories are deleted. Your chats are not affected."
            confirmLabel="Forget everything"
            destructive
            onConfirm={async () => {
              try {
                await http.del("/ai/memory")
                await refresh()
                toast.success("Memory cleared")
              } catch (e) {
                problem(e, "Couldn't clear your memory")
              }
            }}
          />
        )}
      </div>
    </>
  )
}

function MemoryRow({ item }: { item: MemoryItem }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.content)
  const refresh = () => qc.invalidateQueries({ queryKey: memoryKey })

  const save = useMutation({
    mutationFn: (content: string) => api<MemoryItem>(`/ai/memory/${item.id}`, { method: "PATCH", body: { content } }),
    onSuccess: () => {
      setEditing(false)
      void refresh()
    },
    onError: (e) => problem(e, "Couldn't save the change"),
  })
  const remove = useMutation({
    mutationFn: () => http.del(`/ai/memory/${item.id}`),
    onSuccess: () => {
      qc.setQueryData<MemoryState>(memoryKey, (prev) => (prev ? { ...prev, items: prev.items.filter((m) => m.id !== item.id) } : prev))
    },
    onError: (e) => problem(e, "Couldn't delete that"),
  })

  if (editing) {
    return (
      <li>
        <form
          className="flex items-center gap-1.5 rounded-lg border bg-card p-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) save.mutate(text.trim())
          }}
        >
          <Input value={text} maxLength={MAX} onChange={(e) => setText(e.target.value)} aria-label="Edit memory" autoFocus />
          <Button type="submit" size="icon-sm" aria-label="Save" disabled={!text.trim() || save.isPending}>
            <Check />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Cancel"
            onClick={() => {
              setText(item.content)
              setEditing(false)
            }}
          >
            <X />
          </Button>
        </form>
      </li>
    )
  }

  return (
    <li className="group flex items-start gap-2 rounded-lg border bg-card px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm break-words">{item.content}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {item.source === "manual" ? "Added by you" : "Learned from a chat"} · {formatDate(item.updated_at)}
        </p>
      </div>
      <Button variant="ghost" size="icon-sm" aria-label={`Edit “${item.content}”`} onClick={() => setEditing(true)}>
        <Pencil />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Delete “${item.content}”`}
        className="text-muted-foreground hover:text-destructive"
        disabled={remove.isPending}
        onClick={() => remove.mutate()}
      >
        <Trash2 />
      </Button>
    </li>
  )
}
