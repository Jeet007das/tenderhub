import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/** A titled group of fields inside a wizard step. */
export function Section({
  title,
  description,
  icon,
  actions,
  children,
  className,
}: {
  title: string
  description?: ReactNode
  icon?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("space-y-4", className)} aria-label={title}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {icon && (
            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4">
              {icon}
            </div>
          )}
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold">{title}</h3>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}
