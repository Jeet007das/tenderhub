// Knowledge base for the assistant's RAG: upload reference documents, watch them index,
// and re-index the tender corpus.
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { BookOpen, Boxes, CheckCircle2, Clock, Cpu, Database, ExternalLink, FileText, Loader2, RefreshCw, Sparkles, Trash2, XCircle } from "lucide-react"
import { Link } from "react-router"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { DataTable, type Column } from "@/components/common/DataTable"
import { FileDropzone } from "@/components/common/FileDropzone"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { ToneBadge } from "@/components/common/StatusBadge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { openDocument } from "@/components/wizard/documents"
import { ApiError, http } from "@/lib/api"
import { formatDateTime, formatNumber, fromNow } from "@/lib/format"

interface KbDocument {
  document_id: string
  filename: string
  status: "queued" | "indexed" | "failed"
  chunks: number | null
  indexed_at: string | null
  error: string | null
}

interface KbStats {
  tenders_indexed: number
  document_chunks: number
  knowledge_chunks: number
  embedding_provider: string
  embedding_model: string
}

const docsKey = ["ai", "kb", "documents"] as const
const statsKey = ["ai", "kb", "stats"] as const

export default function KnowledgePage() {
  const qc = useQueryClient()
  const stats = useQuery({ queryKey: statsKey, queryFn: () => http.get<KbStats>("/ai/kb/stats") })
  const docs = useQuery({
    queryKey: docsKey,
    queryFn: () => http.get<KbDocument[]>("/ai/kb/documents"),
    // Poll while anything is still being indexed.
    refetchInterval: (q) => ((q.state.data ?? []).some((d) => d.status === "queued") ? 4000 : false),
  })
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: docsKey }), qc.invalidateQueries({ queryKey: statsKey })])
  const s = stats.data

  const columns: Column<KbDocument>[] = [
    {
      key: "file",
      header: "Document",
      cell: (d) => (
        <div className="flex items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <FileText className="size-4" />
          </div>
          <span className="truncate font-medium">{d.filename}</span>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (d) =>
        d.status === "indexed" ? (
          <ToneBadge tone="success">
            <CheckCircle2 className="size-3" /> Indexed
          </ToneBadge>
        ) : d.status === "queued" ? (
          <ToneBadge tone="info">
            <Loader2 className="size-3 animate-spin" /> Indexing
          </ToneBadge>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <ToneBadge tone="danger" className="cursor-help">
                  <XCircle className="size-3" /> Failed
                </ToneBadge>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{d.error ?? "Indexing failed"}</TooltipContent>
          </Tooltip>
        ),
    },
    { key: "chunks", header: "Chunks", className: "text-right tabular", headerClassName: "text-right", cell: (d) => formatNumber(d.chunks) },
    {
      key: "indexed",
      header: "Indexed",
      cell: (d) => (
        <span className="text-sm text-muted-foreground" title={formatDateTime(d.indexed_at)}>
          {d.indexed_at ? fromNow(d.indexed_at) : "—"}
        </span>
      ),
    },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      className: "text-right",
      cell: (d) => (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={`Open ${d.filename}`} onClick={() => void openDocument(d.document_id)}>
            <ExternalLink />
          </Button>
          <ConfirmDialog
            title={`Remove ${d.filename}?`}
            description="The file and its chunks are deleted. The assistant stops citing it."
            confirmLabel="Remove"
            destructive
            onConfirm={async () => {
              try {
                await http.del(`/documents/${d.document_id}`)
                toast.success("Removed from the knowledge base")
                await refresh()
              } catch (e) {
                toast.error(e instanceof ApiError ? e.message : "Couldn't remove the document")
              }
            }}
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label={`Remove ${d.filename}`}>
                <Trash2 />
              </Button>
            }
          />
        </div>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow="AI"
        title="Knowledge base"
        description="Reference documents the assistant reads and cites: procurement manuals, GFR, policy circulars, FAQs."
        actions={
          <>
            <ConfirmDialog
              title="Re-index all tenders?"
              description="Every published tender is re-embedded in the background. Searches keep working meanwhile."
              confirmLabel="Re-index"
              onConfirm={async () => {
                try {
                  const res = await http.post<{ queued: number }>("/ai/kb/reindex-tenders")
                  toast.success(`Queued ${formatNumber(res?.queued ?? 0)} tenders for indexing`)
                  void refresh()
                } catch (e) {
                  toast.error(e instanceof ApiError ? e.message : "Couldn't start re-indexing")
                }
              }}
              trigger={
                <Button variant="outline">
                  <RefreshCw /> Re-index tenders
                </Button>
              }
            />
            <Button asChild>
              <Link to="/assistant">
                <Sparkles /> Try the assistant
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Tenders indexed" value={formatNumber(s?.tenders_indexed ?? 0)} icon={<Database className="size-5" />} loading={stats.isLoading} />
        <StatCard label="Knowledge chunks" value={formatNumber(s?.knowledge_chunks ?? 0)} icon={<BookOpen className="size-5" />} tone="saffron" loading={stats.isLoading} />
        <StatCard label="Tender document chunks" value={formatNumber(s?.document_chunks ?? 0)} icon={<Boxes className="size-5" />} tone="info" loading={stats.isLoading} />
        <StatCard
          label="Embeddings"
          value={<span className="text-lg">{s?.embedding_model ?? "—"}</span>}
          hint={s?.embedding_provider}
          icon={<Cpu className="size-5" />}
          tone="success"
          loading={stats.isLoading}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[380px_minmax(0,1fr)]">
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Add documents</CardTitle>
            <CardDescription>Files are chunked, embedded and searchable within a minute.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <FileDropzone
              kind="knowledge"
              accept=".pdf,.docx,.txt,.md"
              maxSizeMb={25}
              hint="PDF, DOCX, TXT or Markdown · up to 25 MB"
              onUploaded={() => {
                toast.success("Uploaded. Indexing has started.")
                window.setTimeout(() => void refresh(), 800)
              }}
            />
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Clock className="mt-0.5 size-3.5 shrink-0" /> Knowledge files are visible to everyone who can use the assistant.
              Don't upload confidential material.
            </p>
          </CardContent>
        </Card>

        <div>
          {docs.error ? (
            <ErrorState error={docs.error} onRetry={() => void docs.refetch()} />
          ) : (
            <DataTable
              columns={columns}
              rows={docs.data}
              rowKey={(d) => d.document_id}
              loading={docs.isLoading}
              empty={
                <EmptyState
                  icon={<BookOpen />}
                  title="No knowledge documents yet"
                  description="Upload the GFR, your procurement manual or FAQs, and the assistant will cite them in answers."
                />
              }
            />
          )}
        </div>
      </div>
    </>
  )
}
