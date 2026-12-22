import { useEffect } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { KeyRound, Loader2, MailPlus, Send } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { UserAvatar } from "@/components/common/UserAvatar"
import { MultiComboboxField, SelectField, TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime } from "@/lib/format"
import type { AdminUser } from "@/lib/types"

import { RoleBadges, UserStatusBadge } from "./bits"
import { adminKeys, useAssignableRoles } from "./hooks"
import { OrgPickerField } from "./OrgPicker"

function applyServerErrors(e: unknown, setError: (name: never, err: { message: string }) => void) {
  if (e instanceof ApiError) {
    for (const [k, msg] of Object.entries(e.fieldErrors())) setError(k as never, { message: msg })
    toast.error(e.message)
  } else toast.error("Something went wrong")
}

const inviteSchema = z.object({
  email: z.email("Enter a valid email address"),
  full_name: z.string().trim().optional(),
  organization_id: z.string({ error: "Choose an organisation" }).min(1, "Choose an organisation"),
  role_keys: z.array(z.string()).min(1, "Pick at least one role"),
})
type InviteValues = z.infer<typeof inviteSchema>

export function InviteUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const { assignable } = useAssignableRoles()
  const form = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: "", full_name: "", organization_id: "", role_keys: [] },
  })
  useEffect(() => {
    if (!open) form.reset()
  }, [open, form])
  const invite = useMutation({
    mutationFn: (v: InviteValues) => http.post<AdminUser>("/admin/users/invite", { ...v, full_name: v.full_name || null }),
    onSuccess: (u) => {
      toast.success(`Invitation sent to ${u.email}`)
      void qc.invalidateQueries({ queryKey: adminKeys.users })
      onOpenChange(false)
    },
    onError: (e) => applyServerErrors(e, form.setError as never),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MailPlus className="size-5 text-primary" /> Invite a user
          </DialogTitle>
          <DialogDescription>They'll get an email link to set their name and password. Links expire in 7 days.</DialogDescription>
        </DialogHeader>
        <form id="invite-user" noValidate onSubmit={form.handleSubmit((v) => invite.mutate(v))}>
          <FieldGroup>
            <TextField control={form.control} name="email" label="Email" type="email" required autoComplete="off" />
            <TextField control={form.control} name="full_name" label="Full name" description="Optional — they can change it." />
            <OrgPickerField control={form.control} name="organization_id" label="Organisation" required />
            <MultiComboboxField
              control={form.control}
              name="role_keys"
              label="Roles"
              required
              options={assignable.map((r) => ({ value: r.key, label: r.name }))}
              description="You can only grant roles below your own level."
            />
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="invite-user" disabled={invite.isPending}>
            {invite.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send invitation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const editSchema = z.object({
  full_name: z.string().trim().min(2, "Enter a name"),
  status: z.enum(["active", "suspended", "invited", "pending_verification"]),
  organization_id: z.string().nullable(),
  role_keys: z.array(z.string()).min(1, "Keep at least one role"),
})
type EditValues = z.infer<typeof editSchema>

export function EditUserSheet({ user, onClose }: { user: AdminUser | null; onClose: () => void }) {
  const qc = useQueryClient()
  const { user: me, can } = useAuth()
  const { assignable, all } = useAssignableRoles()
  const manage = can("admin.users.manage")
  const self = user?.id === me?.id
  const form = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    values: user
      ? {
          full_name: user.full_name,
          status: user.status,
          organization_id: user.organization?.id ?? null,
          role_keys: user.roles.map((r) => r.key),
        }
      : undefined,
  })
  // Keep roles the editor can't grant visible (and untouchable) instead of silently dropping them.
  const options = [
    ...assignable.map((r) => ({ value: r.key, label: r.name })),
    ...(user?.roles ?? [])
      .filter((r) => !assignable.some((a) => a.key === r.key))
      .map((r) => ({ value: r.key, label: `${all.find((x) => x.key === r.key)?.name ?? r.name} (locked)` })),
  ]
  const save = useMutation({
    mutationFn: (v: EditValues) => {
      const body: Record<string, unknown> = { full_name: v.full_name, role_keys: v.role_keys, organization_id: v.organization_id }
      if (v.status === "active" || v.status === "suspended") body.status = v.status
      return http.patch<AdminUser>(`/admin/users/${user!.id}`, body)
    },
    onSuccess: () => {
      toast.success("User updated")
      void qc.invalidateQueries({ queryKey: adminKeys.users })
      onClose()
    },
    onError: (e) => applyServerErrors(e, form.setError as never),
  })
  const resend = useMutation({
    mutationFn: () => http.post<{ message: string }>(`/admin/users/${user!.id}/resend-invite`),
    onSuccess: (r) => toast.success(r?.message ?? "Invitation re-sent"),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't resend"),
  })
  const reset = useMutation({
    mutationFn: () => http.post<{ message: string }>(`/admin/users/${user!.id}/send-password-reset`),
    onSuccess: (r) => toast.success(r?.message ?? "Password reset email sent"),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't send reset"),
  })
  const statusOptions =
    user?.status === "invited" || user?.status === "pending_verification"
      ? [{ value: user.status, label: user.status === "invited" ? "Invited (not accepted yet)" : "Pending verification" }]
      : [
          { value: "active", label: "Active" },
          { value: "suspended", label: "Suspended — can't sign in" },
        ]
  return (
    <Sheet open={Boolean(user)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {user && (
          <>
            <SheetHeader>
              <div className="flex items-center gap-3">
                <UserAvatar name={user.full_name} documentId={user.avatar_document_id} className="size-12" />
                <div className="min-w-0">
                  <SheetTitle className="truncate">{user.full_name || user.email}</SheetTitle>
                  <SheetDescription className="truncate">{user.email}</SheetDescription>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <UserStatusBadge status={user.status} />
                <RoleBadges roles={user.roles} max={5} />
              </div>
              <dl className="grid grid-cols-2 gap-2 pt-2 text-xs text-muted-foreground">
                <div>
                  <dt>Joined</dt>
                  <dd className="text-foreground">{formatDateTime(user.created_at)}</dd>
                </div>
                <div>
                  <dt>Last sign-in</dt>
                  <dd className="text-foreground">{user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}</dd>
                </div>
              </dl>
            </SheetHeader>
            <Separator />
            <form id="edit-user" noValidate className="px-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
              <FieldGroup>
                <TextField control={form.control} name="full_name" label="Full name" disabled={!manage} />
                <SelectField
                  control={form.control}
                  name="status"
                  label="Status"
                  options={statusOptions}
                  disabled={!manage || self || statusOptions.length === 1}
                  description={self ? "You can't suspend your own account." : undefined}
                />
                <OrgPickerField control={form.control} name="organization_id" label="Organisation" initial={user.organization} />
                <MultiComboboxField control={form.control} name="role_keys" label="Roles" options={options} disabled={!manage || self} />
              </FieldGroup>
            </form>
            {manage && (
              <div className="flex flex-wrap gap-2 px-4">
                {user.status === "invited" && (
                  <Button variant="outline" size="sm" onClick={() => resend.mutate()} disabled={resend.isPending}>
                    <Send /> Resend invitation
                  </Button>
                )}
                {user.status === "active" && (
                  <Button variant="outline" size="sm" onClick={() => reset.mutate()} disabled={reset.isPending}>
                    <KeyRound /> Send password reset
                  </Button>
                )}
              </div>
            )}
            <SheetFooter className="flex-row justify-end">
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              {manage && (
                <Button type="submit" form="edit-user" disabled={save.isPending || !form.formState.isDirty}>
                  {save.isPending && <Loader2 className="animate-spin" />} Save changes
                </Button>
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
