import type { ReactNode } from "react"
import { AlertTriangle, Inbox, Lock, PowerOff, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  problem,
}: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
  /** Marks a whole-page problem for the UI agent ("no_access", "feature_off"). */
  problem?: string
}) {
  return (
    <div
      data-agent-problem={problem}
      className={cn("flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-14 text-center", className)}
    >
      <div className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-6">
        {icon ?? <Inbox />}
      </div>
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const err = error instanceof ApiError ? error : null
  if (err?.code === "feature_disabled") return <FeatureOff className={className} />
  if (err?.status === 403) return <NoAccess className={className} />
  return (
    <div
      role="alert"
      data-agent-problem="error"
      className={cn("flex flex-col items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-6 py-10 text-center", className)}
    >
      <AlertTriangle className="size-7 text-destructive" />
      <div>
        <p className="font-semibold">Something went wrong</p>
        <p className="text-sm text-muted-foreground">{err?.message ?? (error as Error)?.message ?? "Please try again."}</p>
        {err?.requestId && <p className="mt-1 text-xs text-muted-foreground">Reference: {err.requestId}</p>}
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw /> Try again
        </Button>
      )}
    </div>
  )
}

export function NoAccess({ className }: { className?: string }) {
  return (
    <EmptyState
      className={className}
      problem="no_access"
      icon={<Lock />}
      title="You don't have access to this"
      description="Ask an administrator to grant your role the permission you need."
    />
  )
}

export function FeatureOff({ className }: { className?: string }) {
  return (
    <EmptyState
      className={className}
      problem="feature_off"
      icon={<PowerOff />}
      title="This feature is turned off"
      description="An administrator has disabled it for your organisation or role."
    />
  )
}

export function LoadingGrid({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("grid gap-4", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-24 w-full rounded-xl" />
      ))}
    </div>
  )
}
