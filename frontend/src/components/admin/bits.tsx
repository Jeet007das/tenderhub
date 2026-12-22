import { useState, type ReactNode } from "react"
import { Check, Copy, ShieldCheck } from "lucide-react"
import { toast } from "sonner"

import { ToneBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { RoleRef, UserStatus } from "@/lib/types"
import { cn } from "@/lib/utils"

import { USER_STATUS } from "./constants"

export function UserStatusBadge({ status }: { status: UserStatus | string }) {
  const meta = USER_STATUS[status] ?? { label: status, tone: "neutral" as const }
  return (
    <ToneBadge tone={meta.tone} className="gap-1.5">
      <span className="size-1.5 rounded-full bg-current" />
      {meta.label}
    </ToneBadge>
  )
}

const ROLE_TONE: Record<string, string> = {
  super_admin: "bg-saffron/20 text-saffron-foreground border-saffron/40 dark:text-saffron",
  admin: "bg-primary/10 text-primary border-primary/25",
}

export function RoleBadges({ roles, max = 3 }: { roles: RoleRef[]; max?: number }) {
  const shown = roles.slice(0, max)
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((r) => (
        <Badge key={r.key} variant="outline" className={cn("font-medium", ROLE_TONE[r.key] ?? "bg-muted/60")}>
          {(r.key === "super_admin" || r.key === "admin") && <ShieldCheck />}
          {r.name}
        </Badge>
      ))}
      {roles.length > max && <Badge variant="outline">+{roles.length - max}</Badge>}
      {roles.length === 0 && <span className="text-xs text-muted-foreground">No roles</span>}
    </div>
  )
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        } catch {
          toast.error("Couldn't copy to the clipboard")
        }
      }}
    >
      {done ? <Check /> : <Copy />} {done ? "Copied" : label}
    </Button>
  )
}

/** Card with a title row, used to section admin pages consistently. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
  contentClassName,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  contentClassName?: string
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1">
          <CardTitle className="text-base">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  )
}

export function KeyCode({ children }: { children: ReactNode }) {
  return <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{children}</code>
}
