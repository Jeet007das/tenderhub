import type { ReactNode } from "react"

import { ErrorState } from "@/components/common/States"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** Card frame for a chart or insight block, with built-in loading and error states. */
export function ChartCard({
  title,
  description,
  action,
  loading,
  error,
  onRetry,
  children,
  className,
  contentClassName,
  icon,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  loading?: boolean
  error?: unknown
  onRetry?: () => void
  children?: ReactNode
  className?: string
  contentClassName?: string
  icon?: ReactNode
}) {
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          {icon && <span className="text-primary [&_svg]:size-4">{icon}</span>}
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className={cn("min-w-0", contentClassName)}>
        {error ? (
          <ErrorState error={error} onRetry={onRetry} className="py-6" />
        ) : loading ? (
          <Skeleton className="h-56 w-full rounded-lg" />
        ) : (
          children
        )}
      </CardContent>
    </Card>
  )
}
