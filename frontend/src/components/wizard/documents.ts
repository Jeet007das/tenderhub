// Documents linked to a tender or bid: query key, list hook and open-in-new-tab helper.
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"

import { ApiError, http } from "@/lib/api"
import type { DocumentKind, DocumentOut } from "@/lib/types"

export const documentsKey = (kind: DocumentKind, entityType: string, entityId: string) =>
  ["documents", kind, entityType, entityId] as const

/** Open a stored file in a new tab via its short-lived signed URL. The tab opens inside the
 * click (so popup blockers allow it) and is pointed at the URL once it arrives. */
export async function openDocument(id: string) {
  const win = window.open("about:blank", "_blank")
  try {
    const { url } = await http.get<{ url: string }>(`/documents/${id}/url`)
    if (win) {
      win.opener = null
      win.location.href = url
    } else window.location.assign(url)
  } catch (e) {
    win?.close()
    toast.error(e instanceof ApiError ? e.message : "Couldn't open the file")
  }
}

export function useLinkedDocuments(kind: DocumentKind, entityType: string, entityId?: string | null) {
  return useQuery({
    queryKey: documentsKey(kind, entityType, entityId ?? "none"),
    queryFn: () =>
      http.get<DocumentOut[]>("/documents", { kind, linked_entity_type: entityType, linked_entity_id: entityId ?? "" }),
    enabled: Boolean(entityId),
  })
}

