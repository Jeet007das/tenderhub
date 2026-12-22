// Documents linked to an entity (tender or bid): list, open via a signed URL, delete.
import { useQueryClient } from "@tanstack/react-query"
import { ExternalLink, FileArchive, FileImage, FileSpreadsheet, FileText, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { FileDropzone } from "@/components/common/FileDropzone"
import { ErrorState } from "@/components/common/States"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError, http } from "@/lib/api"
import { formatBytes, formatDateTime } from "@/lib/format"
import type { DocumentKind } from "@/lib/types"

import { documentsKey, openDocument, useLinkedDocuments } from "./documents"

function iconFor(doc: { content_type?: string; filename: string }) {
  const name = doc.filename.toLowerCase()
  if (doc.content_type?.startsWith("image/") || /\.(png|jpe?g|webp)$/.test(name)) return <FileImage />
  if (/\.(xlsx|xls|csv)$/.test(name)) return <FileSpreadsheet />
  if (name.endsWith(".zip")) return <FileArchive />
  return <FileText />
}

export function LinkedDocuments({
  kind,
  entityType,
  entityId,
  readOnly,
  accept,
  hint,
  label,
}: {
  kind: DocumentKind
  entityType: string
  entityId: string
  readOnly?: boolean
  accept?: string
  hint?: string
  label?: string
}) {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useLinkedDocuments(kind, entityType, entityId)
  const invalidate = () => qc.invalidateQueries({ queryKey: documentsKey(kind, entityType, entityId) })
  return (
    <div className="space-y-4">
      {!readOnly && (
        <FileDropzone
          kind={kind}
          linkedEntityType={entityType}
          linkedEntityId={entityId}
          accept={accept}
          hint={hint}
          label={label}
          onUploaded={() => void invalidate()}
        />
      )}
      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data && data.length > 0 ? (
        <ul className="divide-y rounded-xl border bg-card">
          {data.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 px-4 py-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4">
                {iconFor(doc)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{doc.title || doc.filename}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBytes(doc.size)} · {formatDateTime(doc.created_at)}
                </p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => void openDocument(doc.id)}>
                <ExternalLink /> Open
              </Button>
              {!readOnly && (
                <ConfirmDialog
                  title={`Delete ${doc.filename}?`}
                  description="The file is removed from storage. This cannot be undone."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={async () => {
                    try {
                      await http.del(`/documents/${doc.id}`)
                      toast.success("File deleted")
                      await invalidate()
                    } catch (e) {
                      toast.error(e instanceof ApiError ? e.message : "Couldn't delete the file")
                    }
                  }}
                  trigger={
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${doc.filename}`}>
                      <Trash2 />
                    </Button>
                  }
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No files uploaded yet.</p>
      )}
    </div>
  )
}
