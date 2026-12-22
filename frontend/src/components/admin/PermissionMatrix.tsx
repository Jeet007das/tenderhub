import { Fragment } from "react"
import { Lock } from "lucide-react"

import { Checkbox } from "@/components/ui/checkbox"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { PermissionGroup, Role } from "@/lib/types"
import { cn } from "@/lib/utils"

import type { Draft } from "./utils"

/** Modules × roles grid. Rows are permissions grouped under module headers; columns are roles. */
export function PermissionMatrix({
  roles,
  groups,
  draft,
  locked,
  canGrant,
  onToggle,
}: {
  roles: Role[]
  groups: PermissionGroup[]
  draft: Draft
  locked: (role: Role) => string | null
  canGrant: (code: string) => boolean
  onToggle: (roleKey: string, code: string, on: boolean) => void
}) {
  return (
    <div className="relative max-h-[70vh] overflow-auto rounded-xl border bg-card">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th className="sticky top-0 left-0 z-30 min-w-64 border-b bg-muted px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide">
              Permission
            </th>
            {roles.map((r) => {
              const lock = locked(r)
              return (
                <th key={r.key} scope="col" className="sticky top-0 z-20 min-w-28 border-b border-l bg-muted px-2 py-3 text-center text-xs font-semibold">
                  <span className="inline-flex items-center gap-1">
                    {r.name}
                    {lock && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Lock aria-label={`${r.name} is locked`} className="size-3 text-muted-foreground" />
                        </TooltipTrigger>
                        <TooltipContent>{lock}</TooltipContent>
                      </Tooltip>
                    )}
                  </span>
                  <span className="block font-mono text-[10px] font-normal text-muted-foreground">L{r.level}</span>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.module}>
              <tr>
                <th
                  colSpan={roles.length + 1}
                  className="sticky left-0 border-b bg-accent/60 px-4 py-2 text-left text-xs font-semibold uppercase tracking-wider text-accent-foreground"
                >
                  {g.module}
                </th>
              </tr>
              {g.permissions.map((p) => (
                <tr key={p.code} className="group">
                  <th scope="row" className="sticky left-0 z-10 border-b bg-card px-4 py-2 text-left font-normal group-hover:bg-muted">
                    <span className="block font-mono text-xs">{p.code}</span>
                    <span className="block text-xs text-muted-foreground">{p.description}</span>
                  </th>
                  {roles.map((r) => {
                    const lock = locked(r)
                    const set = draft[r.key] ?? new Set(r.permissions)
                    const on = set.has(p.code)
                    const changed = on !== r.permissions.includes(p.code)
                    const grantable = canGrant(p.code) || on
                    return (
                      <td
                        key={r.key}
                        className={cn("border-b border-l text-center group-hover:bg-muted/50", changed && "bg-warning/15 group-hover:bg-warning/20")}
                      >
                        <Checkbox
                          aria-label={`${r.name}: ${p.code}`}
                          checked={on}
                          disabled={Boolean(lock) || !grantable}
                          onCheckedChange={(v) => onToggle(r.key, p.code, v === true)}
                        />
                      </td>
                    )
                  })}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}
