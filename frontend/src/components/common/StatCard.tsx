import type { ReactNode } from "react"
import { TrendingDown, TrendingUp } from "lucide-react"

import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const TONES = {
  brand: "from-primary/15 to-primary/0 text-primary",
  saffron: "from-saffron/25 to-saffron/0 text-saffron-foreground dark:text-saffron",
  success: "from-success/15 to-success/0 text-success",
  info: "from-info/15 to-info/0 text-info",
  danger: "from-destructive/15 to-destructive/0 text-destructive",
} as const

export function StatCard({
  label,
  value,
  hint,
  icon,
  trend,
  tone = "brand",
  loading,
  className,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  trend?: { value: number; label?: string }
  tone?: keyof typeof TONES
  loading?: boolean
  className?: string
}) {
  return (
    <Card className={cn("relative overflow-hidden card-hover", className)}>
      <div className={cn("pointer-events-none absolute inset-0 bg-gradient-to-br opacity-60", TONES[tone])} />
      <CardContent className="relative flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          {loading ? (
            <Skeleton className="h-8 w-24" />
          ) : (
            <p className="truncate text-2xl font-bold tracking-tight tabular md:text-3xl">{value}</p>
          )}
          {(hint || trend) && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {trend && (
                <span
                  className={cn(
                    "inline-flex items-center gap-0.5 font-semibold",
                    trend.value >= 0 ? "text-success" : "text-destructive",
                  )}
                >
                  {trend.value >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                  {Math.abs(trend.value).toFixed(0)}%
                </span>
              )}
              {trend?.label ?? hint}
            </div>
          )}
        </div>
        {icon && (
          <div className={cn("grid size-11 shrink-0 place-items-center rounded-xl bg-background/70 shadow-sm ring-1 ring-border [&_svg]:size-5", TONES[tone])}>
            {icon}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
