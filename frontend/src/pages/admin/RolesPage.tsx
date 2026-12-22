import { useMemo, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Crown, KeyRound, Loader2, Lock, Plus, RotateCcw, Save, ShieldCheck, Trash2, Users } from "lucide-react"
import { toast } from "sonner"

import { CreateRoleDialog } from "@/components/admin/CreateRoleDialog"
import { adminKeys, useAssignableRoles, usePermissionGroups, useRoles } from "@/components/admin/hooks"
import { PermissionMatrix } from "@/components/admin/PermissionMatrix"
import { diffCount, type Draft } from "@/components/admin/utils"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState, LoadingGrid } from "@/components/common/States"
import { ToneBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatNumber } from "@/lib/format"
import type { PermissionGroup, Role } from "@/lib/types"
import { cn } from "@/lib/utils"

export default function RolesPage() {
  const qc = useQueryClient()
  const { can, reloadUser } = useAuth()
  const rolesQ = useRoles()
  const groupsQ = usePermissionGroups()
  const { level, superAdmin } = useAssignableRoles()
  const [draft, setDraft] = useState<Draft>({})
  const [createOpen, setCreateOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const roles = useMemo(() => [...(rolesQ.data ?? [])].sort((a, b) => b.level - a.level), [rolesQ.data])
  const groups = groupsQ.data ?? []
  const total = groups.reduce((n, g) => n + g.permissions.length, 0)
  const shownGroups: PermissionGroup[] = useMemo(() => {
    const all = groupsQ.data ?? []
    const t = filter.trim().toLowerCase()
    if (!t) return all
    return all
      .map((g) => ({
        ...g,
        permissions: g.permissions.filter(
          (p) => g.module.toLowerCase().includes(t) || p.code.includes(t) || p.description.toLowerCase().includes(t),
        ),
      }))
      .filter((g) => g.permissions.length)
  }, [groupsQ.data, filter])

  const locked = (r: Role): string | null => {
    if (r.key === "super_admin") return "Super administrator always holds every permission."
    if (r.key === "admin" && !superAdmin) return "Only a super administrator can edit the Administrator role."
    if (!superAdmin && r.level >= level) return "You can only edit roles below your own level."
    return null
  }

  const toggle = (roleKey: string, code: string, on: boolean) =>
    setDraft((d) => {
      const role = roles.find((r) => r.key === roleKey)!
      const next = new Set(d[roleKey] ?? role.permissions)
      if (on) next.add(code)
      else next.delete(code)
      return { ...d, [roleKey]: next }
    })

  const discard = (key: string) =>
    setDraft((d) => {
      const rest = { ...d }
      delete rest[key]
      return rest
    })

  const save = useMutation({
    mutationFn: (r: Role) => http.patch<Role>(`/admin/roles/${r.key}`, { permissions: [...(draft[r.key] ?? [])].sort() }),
    onSuccess: (r) => {
      toast.success(`Saved permissions for ${r.name}`)
      discard(r.key)
      void qc.invalidateQueries({ queryKey: adminKeys.roles })
      void reloadUser()
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the role"),
  })
  const remove = useMutation({
    mutationFn: (r: Role) => http.del(`/admin/roles/${r.key}`),
    onSuccess: (_, r) => {
      toast.success(`Deleted role ${r.name}`)
      discard(r.key)
      void qc.invalidateQueries({ queryKey: adminKeys.roles })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't delete the role"),
  })

  const dirty = roles.filter((r) => diffCount(r, draft[r.key]) > 0)

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Roles & permissions"
        description="Shape what each role can see and do. Changes apply on the users' next request."
        actions={
          <Button onClick={() => setCreateOpen(true)} disabled={!groups.length}>
            <Plus /> Create role
          </Button>
        }
      />
      {rolesQ.isError ? (
        <ErrorState error={rolesQ.error} onRetry={() => rolesQ.refetch()} />
      ) : rolesQ.isLoading ? (
        <LoadingGrid rows={2} />
      ) : (
        <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {roles.map((r) => {
            const lock = locked(r)
            const n = diffCount(r, draft[r.key])
            const count = (draft[r.key] ?? new Set(r.permissions)).size
            return (
              <Card key={r.key} className={cn("card-hover gap-3", r.key === "super_admin" && "border-saffron/40", n > 0 && "ring-2 ring-warning/50")}>
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <div className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">
                      {r.key === "super_admin" ? <Crown className="size-4" /> : r.key === "admin" ? <ShieldCheck className="size-4" /> : <KeyRound className="size-4" />}
                    </div>
                    <div className="flex flex-wrap justify-end gap-1">
                      {r.is_system ? <ToneBadge tone="neutral">System</ToneBadge> : <ToneBadge tone="brand">Custom</ToneBadge>}
                      <Badge variant="outline" className="font-mono">
                        L{r.level}
                      </Badge>
                    </div>
                  </div>
                  <CardTitle className="flex items-center gap-1.5 pt-2">
                    {r.name}
                    {lock && <Lock className="size-3.5 text-muted-foreground" aria-label="Locked" />}
                  </CardTitle>
                  <CardDescription className="line-clamp-2 min-h-10">{r.description || <span className="font-mono">{r.key}</span>}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Users className="size-3.5" /> {formatNumber(r.user_count)} {r.user_count === 1 ? "user" : "users"}
                    </span>
                    <span>
                      {count}/{total || "—"} permissions
                    </span>
                  </div>
                  <Progress value={total ? (count / total) * 100 : 0} className="h-1.5" />
                </CardContent>
                <CardFooter className="gap-2">
                  {n > 0 ? (
                    <>
                      <Button size="sm" onClick={() => save.mutate(r)} disabled={save.isPending}>
                        {save.isPending && save.variables?.key === r.key ? <Loader2 className="animate-spin" /> : <Save />}
                        Save ({n} {n === 1 ? "change" : "changes"})
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => discard(r.key)}>
                        <RotateCcw /> Discard
                      </Button>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">{lock ? "Read-only" : "No unsaved changes"}</span>
                  )}
                  {!r.is_system && !lock && (
                    <ConfirmDialog
                      destructive
                      title={`Delete the ${r.name} role?`}
                      description={
                        r.user_count > 0
                          ? `${r.user_count} user(s) still hold this role. Reassign them first; the server will refuse otherwise.`
                          : "This can't be undone."
                      }
                      confirmLabel="Delete role"
                      onConfirm={() => remove.mutateAsync(r)}
                      trigger={
                        <Button size="icon-sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" aria-label={`Delete ${r.name}`}>
                          <Trash2 />
                        </Button>
                      }
                    />
                  )}
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Permission matrix</h2>
          <p className="text-sm text-muted-foreground">
            Tick to grant. Highlighted cells are unsaved. {dirty.length > 0 && <strong className="text-foreground">{dirty.length} role(s) with unsaved changes.</strong>}
          </p>
        </div>
        <Input aria-label="Filter permissions" placeholder="Filter permissions…" className="h-9 sm:w-72" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {groupsQ.isError ? (
        <ErrorState error={groupsQ.error} onRetry={() => groupsQ.refetch()} />
      ) : groupsQ.isLoading || rolesQ.isLoading ? (
        <Skeleton className="h-96 rounded-xl" />
      ) : (
        <PermissionMatrix roles={roles} groups={shownGroups} draft={draft} locked={locked} canGrant={(c) => can(c)} onToggle={toggle} />
      )}
      {createOpen && (
        <CreateRoleDialog open={createOpen} onOpenChange={setCreateOpen} roles={roles} groups={groups} maxLevel={superAdmin ? 100 : level} />
      )}
    </>
  )
}
