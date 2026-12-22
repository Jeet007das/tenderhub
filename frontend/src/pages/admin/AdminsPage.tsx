import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Crown, Info, Loader2, Lock, Search, Send, ShieldCheck, ShieldPlus, UserMinus, UserPlus } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { RoleBadges, Section, UserStatusBadge } from "@/components/admin/bits"
import { adminKeys, useDebounced } from "@/components/admin/hooks"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { UserAvatar } from "@/components/common/UserAvatar"
import { TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatNumber, fromNow } from "@/lib/format"
import type { AdminUser, Page } from "@/lib/types"
import { cn } from "@/lib/utils"

type AdminRole = "admin" | "super_admin"

const isSuper = (u: AdminUser) => u.roles.some((r) => r.key === "super_admin")

function errMessage(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

function RoleChoice({ value, onChange, allowSuper }: { value: AdminRole; onChange: (v: AdminRole) => void; allowSuper: boolean }) {
  const options: { value: AdminRole; title: string; body: string; icon: React.ReactNode }[] = [
    {
      value: "admin",
      title: "Administrator",
      body: "Manages users, organisations, menus, features and tools. Can't touch super admins.",
      icon: <ShieldCheck className="size-5 text-primary" />,
    },
    {
      value: "super_admin",
      title: "Super administrator",
      body: "Unrestricted, including onboarding other administrators. Grant sparingly.",
      icon: <Crown className="size-5 text-saffron-foreground dark:text-saffron" />,
    },
  ]
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as AdminRole)} className="grid gap-2 sm:grid-cols-2">
      {options.map((o) => (
        <Label
          key={o.value}
          htmlFor={`role-${o.value}`}
          className={cn(
            "flex cursor-pointer flex-col items-start gap-2 rounded-xl border p-3 font-normal transition-colors hover:bg-muted/50",
            value === o.value && "border-primary bg-primary/5 ring-1 ring-primary/30",
            o.value === "super_admin" && !allowSuper && "pointer-events-none opacity-50",
          )}
        >
          <div className="flex w-full items-center justify-between">
            {o.icon}
            <RadioGroupItem id={`role-${o.value}`} value={o.value} disabled={o.value === "super_admin" && !allowSuper} />
          </div>
          <span className="font-semibold">{o.title}</span>
          <span className="text-xs text-muted-foreground">{o.body}</span>
        </Label>
      ))}
    </RadioGroup>
  )
}

const inviteSchema = z.object({
  email: z.email("Enter a valid email address"),
  full_name: z.string().trim().optional(),
})

function InviteAdminDialog({ open, onOpenChange, allowSuper }: { open: boolean; onOpenChange: (o: boolean) => void; allowSuper: boolean }) {
  const qc = useQueryClient()
  const [role, setRole] = useState<AdminRole>("admin")
  const form = useForm<z.infer<typeof inviteSchema>>({ resolver: zodResolver(inviteSchema), defaultValues: { email: "", full_name: "" } })
  const close = (o: boolean) => {
    if (!o) {
      form.reset()
      setRole("admin")
    }
    onOpenChange(o)
  }
  const invite = useMutation({
    mutationFn: (v: z.infer<typeof inviteSchema>) =>
      http.post<AdminUser>("/admin/admins/invite", { email: v.email, full_name: v.full_name || null, role_key: role }),
    onSuccess: (u) => {
      toast.success(`Invitation sent to ${u.email}`)
      void qc.invalidateQueries({ queryKey: adminKeys.admins })
      void qc.invalidateQueries({ queryKey: adminKeys.users })
      close(false)
    },
    onError: (e) => {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors())) form.setError(k as "email", { message: m })
      toast.error(errMessage(e, "Couldn't send the invitation"))
    },
  })
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-5 text-primary" /> Invite an administrator
          </DialogTitle>
          <DialogDescription>They join the platform organisation and get an email link to set a password.</DialogDescription>
        </DialogHeader>
        <form id="invite-admin" noValidate onSubmit={form.handleSubmit((v) => invite.mutate(v))}>
          <FieldGroup>
            <TextField control={form.control} name="email" label="Email" type="email" required autoComplete="off" />
            <TextField control={form.control} name="full_name" label="Full name" />
            <RoleChoice value={role} onChange={setRole} allowSuper={allowSuper} />
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" form="invite-admin" disabled={invite.isPending}>
            {invite.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send invitation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PromoteDialog({
  open,
  onOpenChange,
  allowSuper,
  adminIds,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  allowSuper: boolean
  adminIds: Set<string>
}) {
  const qc = useQueryClient()
  const [q, setQ] = useState("")
  const [picked, setPicked] = useState<AdminUser | null>(null)
  const [role, setRole] = useState<AdminRole>("admin")
  const term = useDebounced(q)
  const close = (o: boolean) => {
    if (!o) {
      setQ("")
      setPicked(null)
      setRole("admin")
    }
    onOpenChange(o)
  }
  const search = useQuery({
    queryKey: [...adminKeys.users, "promote-search", term],
    queryFn: () => http.get<Page<AdminUser>>("/admin/users", { q: term, status: "active", page_size: 8 }),
    enabled: open && term.trim().length >= 2,
  })
  const candidates = (search.data?.items ?? []).filter((u) => !adminIds.has(u.id) || (role === "super_admin" && !isSuper(u)))
  const promote = useMutation({
    mutationFn: () => http.post<AdminUser>(`/admin/admins/${picked!.id}/promote`, { role_key: role }),
    onSuccess: (u) => {
      toast.success(`${u.full_name || u.email} is now ${role === "super_admin" ? "a super administrator" : "an administrator"}`)
      void qc.invalidateQueries({ queryKey: adminKeys.admins })
      void qc.invalidateQueries({ queryKey: adminKeys.users })
      close(false)
    },
    onError: (e) => toast.error(errMessage(e, "Couldn't promote this user")),
  })
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldPlus className="size-5 text-primary" /> Promote an existing user
          </DialogTitle>
          <DialogDescription>Search active users by name or email, then choose the administrator level.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              aria-label="Search users to promote"
              placeholder="Type at least 2 characters…"
              className="pl-9"
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setPicked(null)
              }}
            />
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {search.isFetching && <Skeleton className="h-14 w-full" />}
            {!search.isFetching && term.trim().length >= 2 && candidates.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">No matching active users.</p>
            )}
            {candidates.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => setPicked(u)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg border border-transparent p-2 text-left transition-colors hover:bg-muted",
                  picked?.id === u.id && "border-primary bg-primary/5",
                )}
              >
                <UserAvatar name={u.full_name || u.email} documentId={u.avatar_document_id} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{u.full_name || u.email}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {u.email}
                    {u.organization && ` · ${u.organization.name}`}
                  </p>
                </div>
                <RoleBadges roles={u.roles} max={2} />
              </button>
            ))}
          </div>
          {picked && <RoleChoice value={role} onChange={setRole} allowSuper={allowSuper} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button disabled={!picked || promote.isPending} onClick={() => promote.mutate()}>
            {promote.isPending ? <Loader2 className="animate-spin" /> : <ShieldPlus />} Promote
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function AdminsPage() {
  const qc = useQueryClient()
  const { user: me, reloadUser } = useAuth()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [promoteOpen, setPromoteOpen] = useState(false)
  const amSuper = Boolean(me?.is_super_admin)
  const admins = useQuery({ queryKey: adminKeys.admins, queryFn: () => http.get<AdminUser[]>("/admin/admins") })
  const list = admins.data ?? []
  const supers = list.filter((u) => isSuper(u) && u.status === "active")
  const revoke = useMutation({
    mutationFn: (u: AdminUser) => http.del<AdminUser>(`/admin/admins/${u.id}`),
    onSuccess: (u) => {
      toast.success(`Administrator access revoked for ${u.full_name || u.email}`)
      void qc.invalidateQueries({ queryKey: adminKeys.admins })
      void qc.invalidateQueries({ queryKey: adminKeys.users })
      void reloadUser()
    },
    onError: (e) => toast.error(errMessage(e, "Couldn't revoke access")),
  })

  const lockReason = (u: AdminUser): string | null => {
    if (u.id === me?.id) return "You can't remove your own administrator access."
    if (isSuper(u) && supers.length <= 1) return "The last active super administrator can't be removed."
    if (isSuper(u) && !amSuper) return "Only a super administrator can remove another super administrator."
    return null
  }

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Administrators"
        description="Who can run the platform. Onboard new administrators or promote trusted users."
        actions={
          <>
            <Button variant="outline" onClick={() => setPromoteOpen(true)}>
              <ShieldPlus /> Promote user
            </Button>
            <Button onClick={() => setInviteOpen(true)}>
              <UserPlus /> Invite administrator
            </Button>
          </>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Administrators" value={formatNumber(list.length)} loading={admins.isLoading} icon={<ShieldCheck />} />
        <StatCard
          label="Super administrators"
          value={formatNumber(list.filter(isSuper).length)}
          loading={admins.isLoading}
          icon={<Crown />}
          tone="saffron"
        />
        <StatCard
          label="Pending invitations"
          value={formatNumber(list.filter((u) => u.status === "invited").length)}
          loading={admins.isLoading}
          icon={<Send />}
          tone="info"
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div>
          {admins.isError ? (
            <ErrorState error={admins.error} onRetry={() => admins.refetch()} />
          ) : admins.isLoading ? (
            <div className="grid gap-3 md:grid-cols-2">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-32 rounded-xl" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <EmptyState icon={<ShieldCheck />} title="No administrators yet" description="Invite one to share the load." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {list.map((u) => {
                const lock = lockReason(u)
                return (
                  <Card key={u.id} className={cn("card-hover", isSuper(u) && "border-saffron/40")}>
                    <CardContent className="flex flex-col gap-3">
                      <div className="flex items-start gap-3">
                        <UserAvatar name={u.full_name || u.email} documentId={u.avatar_document_id} className="size-11" />
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 truncate font-semibold">
                            {u.full_name || u.email}
                            {u.id === me?.id && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                          </p>
                          <p className="truncate text-sm text-muted-foreground">{u.email}</p>
                        </div>
                        <UserStatusBadge status={u.status} />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="space-y-1">
                          <RoleBadges roles={u.roles} max={3} />
                          <p className="text-xs text-muted-foreground">
                            {u.last_login_at ? `Signed in ${fromNow(u.last_login_at)}` : "Never signed in"}
                          </p>
                        </div>
                        {lock ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span tabIndex={0} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground">
                                <Lock className="size-3.5" /> Protected
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{lock}</TooltipContent>
                          </Tooltip>
                        ) : (
                          <ConfirmDialog
                            destructive
                            title={`Revoke administrator access for ${u.full_name || u.email}?`}
                            description="Their admin roles are removed immediately. If no roles remain they become a Viewer. Their account stays active."
                            confirmLabel="Revoke access"
                            onConfirm={() => revoke.mutateAsync(u)}
                            trigger={
                              <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
                                <UserMinus /> Revoke
                              </Button>
                            }
                          />
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
        <Section
          title={
            <span className="flex items-center gap-2">
              <Info className="size-4 text-info" /> Built-in protections
            </span>
          }
          description="Enforced by the identity service, mirrored here."
          className="h-fit"
        >
          <ul className="space-y-3 text-sm">
            {[
              ["The last super administrator stays", "The platform always keeps at least one active super administrator; they can't be suspended or demoted."],
              ["No self-demotion", "Nobody can remove or suspend their own administrator access, so you can't lock yourself out."],
              ["Level ceiling", "Administrators can only grant roles below their own level. Only super administrators onboard super administrators."],
              ["Lockout-protected menus", "Menus, Features, Roles and Administrators always stay visible to super administrators."],
              ["Fully audited", "Every invite, promotion and revocation is written to the audit log with before/after state."],
            ].map(([title, body]) => (
              <li key={title} className="flex gap-2.5">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <InviteAdminDialog open={inviteOpen} onOpenChange={setInviteOpen} allowSuper={amSuper} />
      <PromoteDialog open={promoteOpen} onOpenChange={setPromoteOpen} allowSuper={amSuper} adminIds={new Set(list.map((u) => u.id))} />
    </>
  )
}
