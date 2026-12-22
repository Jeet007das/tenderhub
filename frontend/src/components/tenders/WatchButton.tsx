import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Bookmark, BookmarkCheck } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ApiError, api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { cn } from "@/lib/utils"

/** Bookmark toggle (POST/DELETE /tenders/{id}/watch). Optimistic, rolls back on error. */
export function WatchButton({
  tenderId,
  watched,
  variant = "icon",
  className,
}: {
  tenderId: string
  watched: boolean
  variant?: "icon" | "button"
  className?: string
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
