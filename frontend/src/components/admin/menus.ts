import type { Feature, MenuItem, Role } from "@/lib/types"

export interface MenuGroup {
  key: string
  label: string
}

export interface MenusResponse {
  groups: MenuGroup[]
  items: MenuItem[]
}

/** group key → ordered item keys */
export type Containers = Record<string, string[]>

export const LOCKOUT_PROTECTED = ["admin_menus", "admin_features", "admin_roles", "admin_admins"]

export function toContainers(data: MenusResponse): Containers {
  const out: Containers = Object.fromEntries(data.groups.map((g) => [g.key, [] as string[]]))
  for (const item of [...data.items].sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label))) {
    ;(out[item.group] ??= []).push(item.key)
  }
  return out
}

export function findContainer(containers: Containers, id: string): string | undefined {
  if (id.startsWith("group:")) return id.slice(6)
  return Object.keys(containers).find((g) => containers[g].includes(id))
}

/** Payload for PUT /admin/menus/order: spaced sort_order so single inserts stay cheap. */
export function orderPayload(containers: Containers) {
  return Object.entries(containers).flatMap(([group, keys]) => keys.map((key, i) => ({ key, group, sort_order: (i + 1) * 10 })))
}

/**
 * What a user holding only `role` would see — mirrors the identity service's rule for /me/navigation.
 * Features missing from the list are treated as on.
 */
export function visibleForRole(item: MenuItem, role: Pick<Role, "key" | "permissions">, features: Feature[]): boolean {
  const isSuper = role.key === "super_admin"
  if (isSuper && LOCKOUT_PROTECTED.includes(item.key)) return true
  if (!item.is_visible) return false
  if (item.permission && !isSuper && !role.permissions.includes(item.permission)) return false
  if (item.feature) {
    const f = features.find((x) => x.key === item.feature)
    if (f && (!f.enabled || (f.role_keys.length > 0 && !f.role_keys.includes(role.key)))) return false
  }
  if (item.role_keys.length > 0 && !item.role_keys.includes(role.key)) return false
  return true
}
