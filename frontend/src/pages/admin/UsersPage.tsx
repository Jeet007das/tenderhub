import { useState } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { KeyRound, MailPlus, MoreHorizontal, Search, Send, ShieldOff, UserCheck, UserPlus, Users, X } from "lucide-react"
import { toast } from "sonner"

import { RoleBadges, UserStatusBadge } from "@/components/admin/bits"
import { useAssignableRoles, useDebounced, adminKeys } from "@/components/admin/hooks"
import { OrgPicker } from "@/components/admin/OrgPicker"
import { EditUserSheet, InviteUserDialog } from "@/components/admin/UserDialogs"
import { Can } from "@/components/common/Guard"
import { DataTable, PageControls, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { ErrorState } from "@/components/common/States"
import { UserAvatar } from "@/components/common/UserAvatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatNumber, fromNow } from "@/lib/format"
import type { AdminUser, Page } from "@/lib/types"

const PAGE_SIZE = 20

function useStatusTotal(status: string) {
  return useQuery({
    queryKey: [...adminKeys.users, "count", status],
    queryFn: () => http.get<Page<AdminUser>>("/admin/users", { status, page_size: 1 }),
    staleTime: 30_000,
    select: (d) => d.total,
  })
}

export default function UsersPage() {
  const [q, setQ] = useState("")
  const [role, setRole] = useState("all")
  const [status, setStatus] = useState("all")
  const [orgId, setOrgId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [editing, setEditing] = useState<AdminUser | null>(null)
  const term = useDebounced(q)
  const { all: roles } = useAssignableRoles()
  const { can, user: me } = useAuth()
  const manage = can("admin.users.manage")
  const qc = useQueryClient()
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Something went wrong")
  const resend = useMutation({
    mutationFn: (u: AdminUser) => http.post<{ message: string }>(`/admin/users/${u.id}/resend-invite`),
    onSuccess: (r, u) => toast.success(r?.message ?? `Invitation re-sent to ${u.email}`),
    onError: fail,
  })
  const reset = useMutation({
    mutationFn: (u: AdminUser) => http.post<{ message: string }>(`/admin/users/${u.id}/send-password-reset`),
    onSuccess: (r, u) => toast.success(r?.message ?? `Password reset sent to ${u.email}`),
    onError: fail,
  })
  const statusMut = useMutation({
    mutationFn: ({ u, status }: { u: AdminUser; status: "active" | "suspended" }) => http.patch<AdminUser>(`/admin/users/${u.id}`, { status }),
    onSuccess: (u) => {
      toast.success(`${u.full_name || u.email} is now ${u.status}`)
      void qc.invalidateQueries({ queryKey: adminKeys.users })
    },
    onError: fail,
  })

  const params = {
    q: term || undefined,
    role: role === "all" ? undefined : role,
    status: status === "all" ? undefined : status,
    org_id: orgId ?? undefined,
    page,
    page_size: PAGE_SIZE,
  }
  const list = useQuery({
    queryKey: [...adminKeys.users, params],
    queryFn: () => http.get<Page<AdminUser>>("/admin/users", params),
    placeholderData: keepPreviousData,
  })
  const active = useStatusTotal("active")
  const invited = useStatusTotal("invited")
  const pending = useStatusTotal("pending_verification")
  const suspended = useStatusTotal("suspended")
  const filtered = Boolean(term || role !== "all" || status !== "all" || orgId)

  const columns: Column<AdminUser>[] = [
    {
      key: "user",
      header: "User",
      cell: (u) => (
        <div className="flex min-w-0 items-center gap-3">
          <UserAvatar name={u.full_name || u.email} documentId={u.avatar_document_id} className="size-9" />
          <div className="min-w-0">
            <p className="truncate font-medium">{u.full_name || "—"}</p>
            <p className="truncate text-xs text-muted-foreground">{u.email}</p>
          </div>
        </div>
      ),
    },
    { key: "roles", header: "Roles", cell: (u) => <RoleBadges roles={u.roles} /> },
    {
      key: "org",
      header: "Organisation",
      cell: (u) =>
        u.organization ? (
          <div className="min-w-0 max-w-64">
            <p className="truncate text-sm">{u.organization.name}</p>
            <p className="text-xs capitalize text-muted-foreground">{u.organization.type}</p>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    { key: "status", header: "Status", cell: (u) => <UserStatusBadge status={u.status} /> },
    {
      key: "last",
      header: "Last sign-in",
      cell: (u) => <span className="text-sm text-muted-foreground">{u.last_login_at ? fromNow(u.last_login_at) : "Never"}</span>,
    },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      className: "w-10 text-right",
      cell: (u) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.email}`} onClick={(e) => e.stopPropagation()}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onSelect={() => setEditing(u)}>
              <UserCheck /> {manage ? "View & edit" : "View details"}
            </DropdownMenuItem>
            {manage && u.status === "invited" && (
              <DropdownMenuItem onSelect={() => resend.mutate(u)}>
                <Send /> Resend invitation
              </DropdownMenuItem>
            )}
            {manage && u.status === "active" && (
              <DropdownMenuItem onSelect={() => reset.mutate(u)}>
                <KeyRound /> Send password reset
              </DropdownMenuItem>
            )}
            {manage && u.id !== me?.id && (u.status === "active" || u.status === "suspended") && (
              <>
                <DropdownMenuSeparator />
                {u.status === "active" ? (
                  <DropdownMenuItem variant="destructive" onSelect={() => statusMut.mutate({ u, status: "suspended" })}>
                    <ShieldOff /> Suspend
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => statusMut.mutate({ u, status: "active" })}>
                    <UserCheck /> Reactivate
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Users"
        description="Invite people, assign roles and control who can sign in."
        actions={
          <Can perm="admin.users.manage">
            <Button onClick={() => setInviteOpen(true)}>
              <UserPlus /> Invite user
            </Button>
          </Can>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active" value={formatNumber(active.data)} loading={active.isLoading} icon={<Users />} tone="success" />
        <StatCard label="Invited" value={formatNumber(invited.data)} loading={invited.isLoading} icon={<MailPlus />} tone="info" hint="Awaiting acceptance" />
        <StatCard label="Pending verification" value={formatNumber(pending.data)} loading={pending.isLoading} icon={<UserCheck />} tone="saffron" />
        <StatCard label="Suspended" value={formatNumber(suspended.data)} loading={suspended.isLoading} icon={<ShieldOff />} tone="danger" />
      </div>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search users"
            placeholder="Search name or email…"
            className="h-9 pl-9"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setPage(1)
            }}
          />
        </div>
        <Select
          value={role}
          onValueChange={(v) => {
            setRole(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-full lg:w-48" aria-label="Filter by role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            {roles.map((r) => (
              <SelectItem key={r.key} value={r.key}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-full lg:w-48" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="invited">Invited</SelectItem>
            <SelectItem value="pending_verification">Pending verification</SelectItem>
            <SelectItem value="suspended">Suspended</SelectItem>
          </SelectContent>
        </Select>
        <div className="w-full lg:w-64">
          <OrgPicker
            value={orgId}
            allowClear
            placeholder="Any organisation"
            onChange={(id) => {
              setOrgId(id)
              setPage(1)
            }}
          />
        </div>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setQ("")
              setRole("all")
              setStatus("all")
              setOrgId(null)
              setPage(1)
            }}
          >
            <X /> Clear
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={list.data?.items}
            rowKey={(u) => u.id}
            loading={list.isLoading}
            onRowClick={setEditing}
          />
          {list.data && list.data.total > 0 && (
            <PageControls page={page} pageSize={PAGE_SIZE} total={list.data.total} onPageChange={setPage} />
          )}
        </>
      )}
      <InviteUserDialog open={inviteOpen} onOpenChange={setInviteOpen} />
      <EditUserSheet user={editing} onClose={() => setEditing(null)} />
    </>
  )
}
