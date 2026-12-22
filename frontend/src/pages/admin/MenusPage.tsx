import { useMemo, useState } from "react"
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Eye, Loader2, RotateCcw, Save, Undo2 } from "lucide-react"
import { toast } from "sonner"

import { Section } from "@/components/admin/bits"
import { adminKeys, useAssignableRoles, useFeatures } from "@/components/admin/hooks"
import { MenuRowView, SortableMenuRow, type MenuPatch } from "@/components/admin/MenuRow"
import { findContainer, orderPayload, toContainers, visibleForRole, type Containers, type MenusResponse } from "@/components/admin/menus"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { Icon } from "@/components/common/Icon"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState } from "@/components/common/States"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { qk } from "@/lib/queries"
import type { MenuItem } from "@/lib/types"
import { cn } from "@/lib/utils"

function GroupDrop({ id, children, empty }: { id: string; children: React.ReactNode; empty: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `group:${id}` })
  return (
    <div ref={setNodeRef} className={cn("min-h-14 space-y-2 rounded-lg transition-colors", isOver && "bg-primary/5")}>
      {children}
      {empty && (
        <div className={cn("grid h-14 place-items-center rounded-lg border border-dashed text-xs text-muted-foreground", isOver && "border-primary text-primary")}>
          Drop items here
        </div>
      )}
    </div>
  )
}

export default function MenusPage() {
  const qc = useQueryClient()
  const { reloadUser } = useAuth()
  const menus = useQuery({ queryKey: adminKeys.menus, queryFn: () => http.get<MenusResponse>("/admin/menus") })
  const { all: roles } = useAssignableRoles()
  const features = useFeatures()
  const [local, setLocal] = useState<Containers | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [previewRole, setPreviewRole] = useState("viewer")
  const server = useMemo(() => (menus.data ? toContainers(menus.data) : {}), [menus.data])
  const containers = local ?? server
  const byKey = useMemo(() => new Map((menus.data?.items ?? []).map((i) => [i.key, i])), [menus.data])
  const dirty = local !== null && JSON.stringify(orderPayload(local)) !== JSON.stringify(orderPayload(server))

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const afterChange = () => {
    void qc.invalidateQueries({ queryKey: qk.navigation })
    void reloadUser()
  }
  const putItems = (items: MenuItem[]) =>
    qc.setQueryData<MenusResponse>(adminKeys.menus, (d) => (d ? { ...d, items } : d))

  const patch = useMutation({
    mutationFn: ({ key, body }: { key: string; body: MenuPatch }) => http.patch<MenuItem>(`/admin/menus/${key}`, body),
    onMutate: ({ key, body }) => {
      const prev = qc.getQueryData<MenusResponse>(adminKeys.menus)
      if (prev) putItems(prev.items.map((i) => (i.key === key ? { ...i, ...body } : i)))
      return { prev }
    },
    onSuccess: (item) => {
      const cur = qc.getQueryData<MenusResponse>(adminKeys.menus)
      if (cur && item?.key) putItems(cur.items.map((i) => (i.key === item.key ? item : i)))
      toast.success(`Updated “${item?.label ?? "menu"}”`)
      afterChange()
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(adminKeys.menus, ctx.prev)
      toast.error(e instanceof ApiError ? e.message : "Couldn't update the menu item")
    },
  })
  const saveOrder = useMutation({
    mutationFn: () => http.put<{ items: MenuItem[] }>("/admin/menus/order", { items: orderPayload(containers) }),
    onSuccess: (r) => {
      putItems(r.items)
      setLocal(null)
      toast.success("Menu order saved")
      afterChange()
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the order"),
  })
  const reset = useMutation({
    mutationFn: () => http.post<{ items: MenuItem[] }>("/admin/menus/reset"),
    onSuccess: (r) => {
      putItems(r.items)
      setLocal(null)
      toast.success("Menus restored to defaults")
      afterChange()
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't reset menus"),
  })

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id))
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return
    const from = findContainer(containers, String(active.id))
    const to = findContainer(containers, String(over.id))
    if (!from || !to || from === to) return
    const next = { ...containers }
    const overIndex = next[to].indexOf(String(over.id))
    next[from] = next[from].filter((k) => k !== active.id)
    const at = overIndex >= 0 ? overIndex : next[to].length
    next[to] = [...next[to].slice(0, at), String(active.id), ...next[to].slice(at)]
    setLocal(next)
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null)
    if (!over) return
    const g = findContainer(containers, String(active.id))
    const g2 = findContainer(containers, String(over.id))
    if (!g || g !== g2) return
    const oldIndex = containers[g].indexOf(String(active.id))
    const newIndex = containers[g].indexOf(String(over.id))
    if (oldIndex !== newIndex && newIndex >= 0) setLocal({ ...containers, [g]: arrayMove(containers[g], oldIndex, newIndex) })
  }

  const role = roles.find((r) => r.key === previewRole) ?? roles[roles.length - 1]
  const preview = (menus.data?.groups ?? [])
    .map((g) => ({
      ...g,
      items: (containers[g.key] ?? []).map((k) => byKey.get(k)!).filter((i) => i && role && visibleForRole(i, role, features.data ?? [])),
    }))
    .filter((g) => g.items.length)
  const active = activeId ? byKey.get(activeId) : undefined

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Menus"
        description="Arrange the sidebar, rename entries, swap icons and restrict items to roles. Item edits save instantly; drag order saves on demand."
        actions={
          <>
            <ConfirmDialog
              destructive
              title="Reset all menus to defaults?"
              description="Labels, icons, order, visibility and role restrictions return to the built-in catalog. This affects every user."
              confirmLabel="Reset menus"
              onConfirm={() => reset.mutateAsync()}
              trigger={
                <Button variant="outline">
                  <RotateCcw /> Reset to defaults
                </Button>
              }
            />
            {dirty && (
              <Button variant="ghost" onClick={() => setLocal(null)}>
                <Undo2 /> Discard order
              </Button>
            )}
            <Button onClick={() => saveOrder.mutate()} disabled={!dirty || saveOrder.isPending}>
              {saveOrder.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save order
            </Button>
          </>
        }
      />
      {dirty && (
        <div role="status" className="mb-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-sm">
          You've rearranged the menu. <strong>Save order</strong> to publish it to everyone.
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          {menus.isError ? (
            <ErrorState error={menus.error} onRetry={() => menus.refetch()} />
          ) : menus.isLoading ? (
            Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-48 rounded-xl" />)
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
              {menus.data!.groups.map((g) => {
                const keys = containers[g.key] ?? []
                return (
                  <Section
                    key={g.key}
                    title={g.label}
                    description={<span className="font-mono text-xs">{g.key}</span>}
                    actions={<Badge variant="secondary">{keys.length} items</Badge>}
                  >
                    <SortableContext id={g.key} items={keys} strategy={verticalListSortingStrategy}>
                      <GroupDrop id={g.key} empty={keys.length === 0}>
                        {keys.map((k) => {
                          const item = byKey.get(k)
                          return item ? (
                            <SortableMenuRow key={k} item={item} roles={roles} onPatch={(body) => patch.mutate({ key: k, body })} />
                          ) : null
                        })}
                      </GroupDrop>
                    </SortableContext>
                  </Section>
                )
              })}
              <DragOverlay>{active ? <MenuRowView item={active} roles={roles} overlay /> : null}</DragOverlay>
            </DndContext>
          )}
        </div>
        <Section
          className="h-fit xl:sticky xl:top-20"
          title={
            <span className="flex items-center gap-2">
              <Eye className="size-4 text-primary" /> Preview as role
            </span>
          }
          description="The sidebar a user holding only this role would see, including unsaved order."
        >
          <Select value={role?.key} onValueChange={setPreviewRole}>
            <SelectTrigger className="mb-4 w-full" aria-label="Preview role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roles.map((r) => (
                <SelectItem key={r.key} value={r.key}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <nav aria-label="Sidebar preview" className="rounded-xl border bg-sidebar p-2 text-sidebar-foreground">
            {menus.isLoading && <Skeleton className="h-64" />}
            {!menus.isLoading && preview.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">Nothing visible for this role.</p>}
            {preview.map((g) => (
              <div key={g.key} className="mb-2 last:mb-0">
                <p className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60">{g.label}</p>
                {g.items.map((i) => (
                  <div key={i.key} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-sidebar-accent">
                    <Icon name={i.icon} className="size-4 shrink-0" />
                    <span className="truncate">{i.label}</span>
                  </div>
                ))}
              </div>
            ))}
          </nav>
          {role && (
            <p className="mt-3 text-xs text-muted-foreground">
              {preview.reduce((n, g) => n + g.items.length, 0)} of {menus.data?.items.length ?? 0} items visible to {role.name}.
              {role.permissions.length === 0 && role.key !== "super_admin" && " (Role permissions unavailable — showing permission-free items only.)"}
            </p>
          )}
        </Section>
      </div>
    </>
  )
}
