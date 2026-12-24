import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Bookmark, BookmarkCheck } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { useAgentAction } from "@/agent/registry"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ApiError, api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { cn } from "@/lib/utils"

/**
 * Bookmark toggle (POST/DELETE /tenders/{id}/watch). Optimistic, rolls back on error.
 * With `agent`, the UI agent can press it too (tender.watch / tender.unwatch); one per page.
 */
export function WatchButton({
  tenderId,
  watched,
  variant = "icon",
  className,
  agent,
}: {
  tenderId: string
  watched: boolean
  variant?: "icon" | "button"
  className?: string
  agent?: boolean
}) {
  const { feature } = useAuth()
  const queryClient = useQueryClient()
  const [on, setOn] = useState(watched)
  const [prev, setPrev] = useState(watched)
  if (prev !== watched) {
    setPrev(watched)
    setOn(watched)
  }
  const mutation = useMutation({
    mutationFn: (next: boolean) =>
      api<{ is_watched: boolean }>(`/tenders/${tenderId}/watch`, { method: next ? "POST" : "DELETE" }),
    onMutate: (next) => setOn(next),
    onSuccess: (res, next) => {
      setOn(res?.is_watched ?? next)
      toast.success(next ? "Added to your watchlist" : "Removed from your watchlist")
      void queryClient.invalidateQueries({ queryKey: ["watchlist"] })
      void queryClient.invalidateQueries({ queryKey: ["tender", tenderId] })
    },
    onError: (e, next) => {
      setOn(!next)
      toast.error(e instanceof ApiError ? e.message : "Couldn't update your watchlist")
    },
  })
  const agentOn = Boolean(agent) && feature("watchlist")
  useAgentAction(
    "tender.watch",
    async () => {
      if (!on) await mutation.mutateAsync(true)
      return { ok: true, detail: { tender_id: tenderId, watched: true } }
    },
    agentOn,
  )
  useAgentAction(
    "tender.unwatch",
    async () => {
      if (on) await mutation.mutateAsync(false)
      return { ok: true, detail: { tender_id: tenderId, watched: false } }
    },
    agentOn,
  )
  if (!feature("watchlist")) return null
  const label = on ? "Remove from watchlist" : "Add to watchlist"
  const Icon = on ? BookmarkCheck : Bookmark

  if (variant === "button") {
    return (
      <Button
        variant={on ? "secondary" : "outline"}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          mutation.mutate(!on)
        }}
        disabled={mutation.isPending}
        className={className}
        aria-pressed={on}
        data-agent-action={agentOn ? "tender.watch tender.unwatch" : undefined}
      >
        <Icon className={cn(on && "fill-primary/20 text-primary")} />
        {on ? "Watching" : "Watch"}
      </Button>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={on}
          data-agent-action={agentOn ? "tender.watch tender.unwatch" : undefined}
          disabled={mutation.isPending}
          className={cn(on && "text-primary", className)}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            mutation.mutate(!on)
          }}
        >
          <Icon className={cn(on && "fill-primary/20")} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
