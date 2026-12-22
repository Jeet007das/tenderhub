import type { ReactNode } from "react"

import { useAuth } from "@/lib/auth"

import { FeatureOff, NoAccess } from "./States"

/** Page-level guard: renders a friendly block instead of the page when access is missing. */
export function Guard({
  perm,
  any,
  feature,
  children,
}: {
  perm?: string | string[]
  any?: boolean
  feature?: string
  children: ReactNode
}) {
  const { can, feature: featureOn } = useAuth()
  if (feature && !featureOn(feature)) return <FeatureOff className="mt-10" />
  if (perm && !can(perm, { any })) return <NoAccess className="mt-10" />
  return <>{children}</>
}

/** Inline guard for buttons and sections: renders nothing (or a fallback) without access. */
export function Can({
  perm,
  any,
  feature,
  children,
  fallback = null,
}: {
  perm?: string | string[]
  any?: boolean
  feature?: string
  children: ReactNode
  fallback?: ReactNode
}) {
  const { can, feature: featureOn } = useAuth()
  if (feature && !featureOn(feature)) return <>{fallback}</>
  if (perm && !can(perm, { any })) return <>{fallback}</>
  return <>{children}</>
}
