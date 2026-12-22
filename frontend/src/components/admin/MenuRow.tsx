import { useState } from "react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical, Lock } from "lucide-react"

import { Icon } from "@/components/common/Icon"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { MenuItem, Role } from "@/lib/types"
import { cn } from "@/lib/utils"

import { IconPicker } from "./IconPicker"
import { RolePicker } from "./RolePicker"

export type MenuPatch = Partial<Pick<MenuItem, "label" | "icon" | "is_visible" | "role_keys">>

function InlineLabel({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const v = draft?.trim()
    setDraft(null)
    if (v && v !== value) onCommit(v)
  }
  return (
    <Input
      aria-label="Menu label"
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur()
        if (e.key === "Escape") {
          setDraft(null)
          e.currentTarget.blur()
        }
      }}
      className="h-8 border-transparent bg-transparent px-2 font-medium shadow-none hover:border-input focus-visible:bg-background"
    />
  )
}

export function MenuRowView({
  item,
  roles,
  onPatch,
  handle,
  dragging,
  overlay,
}: {
  item: MenuItem
  roles: Pick<Role, "key" | "name">[]
  onPatch?: (patch: MenuPatch) => void
  handle?: React.ReactNode
  dragging?: boolean
  overlay?: boolean
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 pr-3 transition-shadow md:flex-nowrap",
        !item.is_visible && "bg-muted/40",
        dragging && "opacity-40",
        overlay && "shadow-xl ring-2 ring-primary/40",
      )}
    >
      {handle}
      {onPatch ? (
        <IconPicker value={item.icon} onChange={(icon) => onPatch({ icon })} label={`Icon for ${item.label}`} />
      ) : (
        <span className="grid size-8 place-items-center rounded-md border">
          <Icon name={item.icon} className="size-4" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        {onPatch ? <InlineLabel value={item.label} onCommit={(label) => onPatch({ label })} /> : <p className="px-2 font-medium">{item.label}</p>}
        <p className="truncate px-2 font-mono text-[11px] text-muted-foreground">
          {item.path}
          {item.permission && ` · ${item.permission}`}
          {item.feature && ` · ⚑ ${item.feature}`}
        </p>
      </div>
      {item.is_lockout_protected && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="outline" className="gap-1 border-saffron/40 bg-saffron/10 text-saffron-foreground dark:text-saffron">
              <Lock /> Protected
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-60">Always shown to super administrators, so nobody can lock themselves out.</TooltipContent>
        </Tooltip>
      )}
      <RolePicker roles={roles} value={item.role_keys} size="sm" disabled={!onPatch} ariaLabel={`Roles for ${item.label}`} onChange={(role_keys) => onPatch?.({ role_keys })} />
      <Switch aria-label={`Show ${item.label}`} checked={item.is_visible} disabled={!onPatch} onCheckedChange={(is_visible) => onPatch?.({ is_visible })} />
    </div>
  )
}

export function SortableMenuRow({
  item,
  roles,
  onPatch,
}: {
  item: MenuItem
  roles: Pick<Role, "key" | "name">[]
  onPatch: (patch: MenuPatch) => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <MenuRowView
        item={item}
        roles={roles}
        onPatch={onPatch}
        dragging={isDragging}
        handle={
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Drag ${item.label}`}
            className="grid h-8 w-6 cursor-grab touch-none place-items-center rounded text-muted-foreground hover:bg-muted active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </button>
        }
      />
    </div>
  )
}
