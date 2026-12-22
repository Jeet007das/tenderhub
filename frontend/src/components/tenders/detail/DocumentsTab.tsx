import { Download, FileArchive, FileSpreadsheet, FileText, FolderOpen, Loader2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { EmptyState } from "@/components/common/States"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { ApiError } from "@/lib/api"
import { formatBytes } from "@/lib/format"
import type { TenderDocumentRef } from "@/lib/types"

import { useEnumLabel } from "../labels"
import { openDocument } from "./utils"

function iconFor(filename: string) {
  const ext = filename.split(".").pop()?.toLowerCase()
  if (ext === "xls" || ext === "xlsx" || ext === "csv") return FileSpreadsheet
  if (ext === "zip" || ext === "rar" || ext === "7z") return FileArchive
  return FileText
}

export function DocumentsTab({ documents }: { documents: TenderDocumentRef[] }) {
  const enumLabel = useEnumLabel()
  const [busy, setBusy] = useState<string | null>(null)
  if (!documents.length) {
    return <EmptyState icon={<FolderOpen />} title="No documents attached" description="The buyer hasn't uploaded any documents for this tender yet." />
  }
  const download = async (doc: TenderDocumentRef) => {
    setBusy(doc.document_id)
    try {
      await openDocument(doc.document_id)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't open the document")
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {documents.map((d) => {
        const FileIcon = iconFor(d.filename)
        return (
          <Card key={d.document_id} size="sm" className="card-hover">
            <div className="flex items-center gap-3 px-(--card-spacing)">
              <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <FileIcon className="size-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.title || d.filename}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {enumLabel("document_kinds", d.kind)} · {d.filename} · {formatBytes(d.size)}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void download(d)}
                disabled={busy === d.document_id}
                aria-label={`Download ${d.title || d.filename}`}
              >
                {busy === d.document_id ? <Loader2 className="animate-spin" /> : <Download />}
                Download
              </Button>
            </div>
          </Card>
        )
      })}
    </div>
  )
}
