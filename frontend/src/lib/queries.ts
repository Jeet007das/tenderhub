import { useQuery } from "@tanstack/react-query"

import { http } from "./api"
import { useAuth } from "./auth"
import type { DomainMeta, Enums, Navigation, StateMeta } from "./types"

/** Query keys in one place so mutations can invalidate precisely. */
export const qk = {
  me: ["me"] as const,
  navigation: ["navigation"] as const,
  states: ["meta", "states"] as const,
  domains: ["meta", "domains"] as const,
  enums: ["meta", "enums"] as const,
  unread: ["notifications", "unread"] as const,
  documentUrl: (id: string) => ["documents", id, "url"] as const,
}

const forever = { staleTime: Infinity, gcTime: Infinity } as const

export function useStates() {
  return useQuery({ queryKey: qk.states, queryFn: () => http.get<StateMeta[]>("/meta/states"), ...forever })
}

export function useDomains() {
  return useQuery({ queryKey: qk.domains, queryFn: () => http.get<DomainMeta[]>("/meta/domains"), ...forever })
}

export function useEnums() {
  return useQuery({ queryKey: qk.enums, queryFn: () => http.get<Enums>("/meta/enums"), ...forever })
}

/** Label lookups for state codes, domain keys and enum values. */
export function useLabels() {
  const states = useStates().data ?? []
  const domains = useDomains().data ?? []
  const enums = useEnums().data
  const stateName = (code?: string | null) => states.find((s) => s.code === code)?.name ?? code ?? ""
  const domainName = (key?: string | null) => domains.find((d) => d.key === key)?.name ?? key ?? ""
  const enumLabel = (group: keyof Enums, value?: string | null) =>
    enums?.[group]?.find((o) => o.value === value)?.label ?? value ?? ""
  return { stateName, domainName, enumLabel }
}

export function useNavigation() {
  const { status } = useAuth()
  return useQuery({
    queryKey: qk.navigation,
    queryFn: () => http.get<Navigation>("/me/navigation"),
    enabled: status === "authenticated",
    staleTime: 60_000,
  })
}

export function useUnreadCount() {
  const { status } = useAuth()
  return useQuery({
    queryKey: qk.unread,
    queryFn: () => http.get<{ count: number }>("/notifications/unread-count"),
    enabled: status === "authenticated",
    refetchInterval: 30_000,
    retry: false,
  })
}

/** Short-lived signed URL for a stored file (avatars, documents). Works in <img src>. */
export function useDocumentUrl(documentId?: string | null) {
  return useQuery({
    queryKey: qk.documentUrl(documentId ?? "none"),
    queryFn: () => http.get<{ url: string; expires_in: number }>(`/documents/${documentId}/url`),
    enabled: Boolean(documentId),
    staleTime: 4 * 60_000,
    retry: false,
  })
}
