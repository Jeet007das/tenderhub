import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { Feature, PermissionGroup, Role } from "@/lib/types"

import { FALLBACK_ROLES } from "./constants"

export const adminKeys = {
  users: ["admin", "users"] as const,
  admins: ["admin", "admins"] as const,
  roles: ["admin", "roles"] as const,
  permissions: ["admin", "permissions"] as const,
  menus: ["admin", "menus"] as const,
  features: ["admin", "features"] as const,
  orgs: ["admin", "organizations"] as const,
  tools: ["admin", "mcp-tools"] as const,
  audit: ["admin", "audit"] as const,
}

export function useRoles(enabled = true) {
  return useQuery({
    queryKey: adminKeys.roles,
    queryFn: () => http.get<Role[]>("/admin/roles"),
    enabled,
    staleTime: 30_000,
  })
}

export function usePermissionGroups(enabled = true) {
  return useQuery({
    queryKey: adminKeys.permissions,
    queryFn: () => http.get<PermissionGroup[]>("/admin/permissions"),
    enabled,
    staleTime: Infinity,
  })
}

export function useFeatures(enabled = true) {
  return useQuery({
    queryKey: adminKeys.features,
    queryFn: () => http.get<Feature[]>("/admin/features"),
    enabled,
    staleTime: 15_000,
  })
}

/**
 * Roles the caller may hand out: below their own highest level (super admins: any).
 * The server enforces the same rule; this only keeps the UI honest.
 */
export function useAssignableRoles() {
  const { user, can } = useAuth()
  const query = useRoles(can("admin.roles.manage") || can("admin.users.manage"))
  return useMemo(() => {
    const all = query.data?.length ? query.data : FALLBACK_ROLES
    const mine = new Set((user?.roles ?? []).map((r) => r.key))
    const superAdmin = Boolean(user?.is_super_admin) || mine.has("super_admin")
    const level = superAdmin ? Infinity : Math.max(0, ...all.filter((r) => mine.has(r.key)).map((r) => r.level))
    const assignable = all.filter((r) => superAdmin || r.level < level)
    return { all, assignable, level, superAdmin, isLoading: query.isLoading }
  }, [query.data, query.isLoading, user])
}

/** Value that settles `delay` ms after the last change (search boxes). */
export function useDebounced<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return settled
}
