// Import real tenders from a CSV: choose what is being imported, drop the file, check the preview of
// every row (a dry run on the server), then import. Listings from other portals are admin-only;
// buyers load their own tenders as drafts.
import { useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Download,
  ExternalLink,
  FilePenLine,
  FileSpreadsheet,
  FileUp,
  Globe,
  History,
  ListChecks,
  RefreshCw,
  TriangleAlert,
  Upload,
} from "lucide-react"
import { Link } from "react-router"
import { toast } from "sonner"

import { PageHeader } from "@/components/common/PageHeader"
import { EmptyState } from "@/components/common/States"
import { TenderStatusBadge, ToneBadge } from "@/components/common/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatBytes, formatDateTime, formatNumber } from "@/lib/format"
import type { ImportAction, ImportBatch, ImportColumn, ImportMode, ImportResult, ImportRow } from "@/lib/types"
import { cn } from "@/lib/utils"

const MAX_MB = 5
const ACCEPT = ".csv,.tsv,.txt"
const PAGE = 100

const ACTION: Record<ImportAction, { label: string; tone: "success" | "info" | "neutral" | "danger" }> = {
  create: { label: "New", tone: "success" },
  update: { label: "Update", tone: "info" },
  unchanged: { label: "No change", tone: "neutral" },
  error: { label: "Skipped", tone: "danger" },
}

const FIELD_NAMES: Record<string, string> = {
  reference_no: "Reference",
  bid_submission_end: "Closing date",
  bid_opening_at: "Opening date",
  prebid_meeting_at: "Pre-bid meeting",
  published_at: "Published date",
  estimated_value: "Value",
  emd_amount: "EMD",
  tender_fee: "Tender fee",
  source_url: "Link",
  buyer: "Buyer",
}
const fieldName = (field: string) => FIELD_NAMES[field] ?? field.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())

type Filter = "all" | "errors" | "warnings"

export default function ImportTendersPage() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const canList = can("tender.manage_all")
  const [mode, setMode] = useState<ImportMode>(canList ? "listing" : "draft")
  const [portal, setPortal] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [done, setDone] = useState<ImportResult | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState<"preview" | "import" | "template" | null>(null)

  const batches = useQuery({
    queryKey: ["import-batches"],
    queryFn: ({ signal }) => http.get<ImportBatch[]>("/tenders/import/batches", { limit: 10 }, signal),
  })

  async function send(chosen: File, dryRun: boolean, importMode = mode): Promise<ImportResult> {
    const form = new FormData()
    form.append("file", chosen)
    form.append("mode", importMode)
    form.append("dry_run", String(dryRun))
    if (importMode === "listing" && portal.trim()) form.append("source_portal", portal.trim())
    return api<ImportResult>("/tenders/import", { method: "POST", body: form })
  }

  async function runPreview(chosen: File, importMode = mode) {
    setBusy("preview")
    setError(null)
    setPreview(null)
    setDone(null)
    try {
      setPreview(await send(chosen, true, importMode))
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "network", "The preview failed. Check your connection and try again."))
    } finally {
      setBusy(null)
    }
  }

  function choose(chosen: File | undefined) {
    if (!chosen) return
    const extension = chosen.name.toLowerCase().split(".").pop() ?? ""
    if (["xlsx", "xls", "xlsm", "ods"].includes(extension)) {
      toast.error("Save the sheet as CSV first", { description: "In Excel: File → Save As → CSV UTF-8." })
      return
    }
    if (chosen.size > MAX_MB * 1024 * 1024) {
      toast.error(`${chosen.name} is larger than ${MAX_MB} MB`, { description: "Split it into smaller files." })
      return
    }
    setFile(chosen)
    void runPreview(chosen)
  }

  function changeMode(next: ImportMode) {
    setMode(next)
    if (file) void runPreview(file, next)
  }

  async function runImport() {
    if (!file) return
    setBusy("import")
    setError(null)
    try {
      const result = await send(file, false)
      setDone(result)
      setPreview(null)
      const { create, update } = result.summary
      toast.success("Import complete", { description: `${create} new, ${update} updated.` })
      void qc.invalidateQueries({ queryKey: ["import-batches"] })
      void qc.invalidateQueries({ queryKey: ["tenders"] })
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "network", "The import failed. Nothing was saved; try again."))
    } finally {
      setBusy(null)
    }
  }

  async function downloadTemplate() {
    setBusy("template")
    try {
      const res = await api<Response>("/tenders/import/template.csv", { raw: true })
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement("a")
      a.href = url
      a.download = "tenderhub-import-template.csv"
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "The template couldn't be downloaded")
    } finally {
      setBusy(null)
    }
  }

  function reset() {
    setFile(null)
    setPreview(null)
    setDone(null)
    setError(null)
  }

  const importable = preview ? preview.summary.create + preview.summary.update : 0

  return (
    <div>
      <PageHeader
        eyebrow="Procurement"
        title="Import tenders"
        description="Bring real tenders in from a CSV file: listings published on CPPP, GeM or a state portal, or your own tenders as drafts."
        actions={
          <>
            <Button variant="ghost" asChild>
              <Link to="/manage/tenders">
                <ArrowLeft /> My tenders
              </Link>
            </Button>
            <Button variant="outline" onClick={() => void downloadTemplate()} disabled={busy === "template"}>
              {busy === "template" ? <Spinner /> : <Download />} CSV template
            </Button>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <StepDot n={1} /> What are you importing?
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <ModeChoice mode={mode} onChange={changeMode} canList={canList} disabled={busy !== null} />
              {mode === "listing" && (
                <div className="grid gap-1.5 sm:max-w-sm">
                  <Label htmlFor="import-portal">Source portal</Label>
                  <Input
                    id="import-portal"
                    value={portal}
                    onChange={(e) => setPortal(e.target.value)}
                    placeholder="e.g. CPPP, GeM, Mahatenders"
                    maxLength={60}
                  />
                  <p className="text-xs text-muted-foreground">Used for rows without a Portal column.</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <StepDot n={2} /> Choose the CSV file
              </CardTitle>
              <CardDescription>
                Up to {MAX_MB} MB and 2,000 rows. Column names are matched loosely, so a CPPP export works as it is.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Dropzone file={file} busy={busy === "preview"} onFile={choose} onClear={reset} />
              {error && <ImportError error={error} />}
            </CardContent>
          </Card>

          {busy === "preview" && (
            <Card>
              <CardContent className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
                <Spinner /> Checking every row…
              </CardContent>
            </Card>
          )}

          {preview && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <StepDot n={3} /> Check the preview
                </CardTitle>
                <CardDescription>Nothing has been saved yet. Rows with errors are skipped.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <SummaryTiles result={preview} />
                <ColumnChips result={preview} />
                <RowsTable rows={preview.rows} mode={preview.mode} />
                <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-muted-foreground">
                    {importable === 0
                      ? "No row can be imported yet: fix the errors in the file and choose it again."
                      : `${formatNumber(preview.summary.create)} new and ${formatNumber(preview.summary.update)} updated ${
                          preview.mode === "draft" ? "drafts" : "listings"
                        }.`}
                  </p>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => file && void runPreview(file)} disabled={busy !== null}>
                      <RefreshCw /> Preview again
                    </Button>
                    <Button onClick={() => void runImport()} disabled={importable === 0 || busy !== null} className="shadow-md shadow-primary/20">
                      {busy === "import" ? <Spinner /> : <Upload />} Import {formatNumber(importable)}{" "}
                      {importable === 1 ? "tender" : "tenders"}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {done && (
            <Card className="border-success/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base text-success">
                  <CheckCircle2 className="size-5" /> Imported {done.filename}
                </CardTitle>
                <CardDescription>
                  {formatNumber(done.summary.create)} new, {formatNumber(done.summary.update)} updated,{" "}
                  {formatNumber(done.summary.unchanged)} unchanged and {formatNumber(done.summary.errors)} skipped.
                  {done.mode === "listing" && done.summary.update > 0 && " Changed dates and amounts were recorded as corrigenda, and watchers were told."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <RowsTable rows={done.rows} mode={done.mode} />
                <div className="flex flex-wrap gap-2">
                  <Button asChild>
                    <Link to={done.mode === "draft" ? "/manage/tenders?status=draft" : "/tenders?sort=newest"}>
                      {done.mode === "draft" ? "Open my drafts" : "See them in Explore"}
                    </Link>
                  </Button>
                  <Button variant="outline" onClick={reset}>
                    <FileUp /> Import another file
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <aside className="space-y-6">
          <ColumnsHelp />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="size-4" /> Recent imports
              </CardTitle>
            </CardHeader>
            <CardContent>
              {batches.isLoading ? (
                <Spinner />
              ) : (batches.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No imports yet.</p>
              ) : (
                <ul className="space-y-3" aria-label="Recent imports">
                  {batches.data?.map((b) => (
                    <li key={b.id} className="space-y-0.5 text-sm">
                      <p className="truncate font-medium" title={b.filename}>{b.filename}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTime(b.created_at)} · {b.created_by_name ?? "Unknown"}
                      </p>
                      <p className="text-xs">
                        <span className="text-success">{b.created_count} new</span> ·{" "}
                        <span className="text-info">{b.updated_count} updated</span> ·{" "}
                        <span className="text-muted-foreground">{b.skipped_count} skipped</span>
                        {b.mode === "draft" ? " · drafts" : b.source_portal ? ` · ${b.source_portal}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  )
}

function StepDot({ n }: { n: number }) {
  return (
    <span className="grid size-6 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>
      {n}
    </span>
  )
}

function ModeChoice({
  mode,
  onChange,
  canList,
  disabled,
}: {
  mode: ImportMode
  onChange: (mode: ImportMode) => void
  canList: boolean
  disabled: boolean
}) {
  const id = useId()
  const options: { value: ImportMode; icon: ReactNode; label: string; description: string; locked?: boolean }[] = [
    {
      value: "listing",
      icon: <Globe className="size-4" />,
      label: "Listings from other portals",
      description: "Searchable, alertable and watchable here. Bidders follow the link to bid on the source portal.",
      locked: !canList,
    },
    {
      value: "draft",
      icon: <FilePenLine className="size-4" />,
      label: "Our own tenders, as drafts",
      description: "Load your NIT register as drafts, then complete and publish each one here.",
    },
  ]
  return (
    <RadioGroup
      value={mode}
      onValueChange={(v) => onChange(v as ImportMode)}
      disabled={disabled}
      aria-label="What are you importing?"
      className="grid gap-3 sm:grid-cols-2"
    >
      {options.map((o) => {
        const checked = mode === o.value
        return (
          <label
            key={o.value}
            htmlFor={`${id}-${o.value}`}
            className={cn(
              "relative flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-3.5 transition-all",
              "hover:border-primary/40 hover:bg-muted/30 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
              checked && "border-primary bg-primary/5 shadow-sm shadow-primary/10 hover:bg-primary/5",
              o.locked && "pointer-events-none opacity-60",
            )}
          >
            <RadioGroupItem id={`${id}-${o.value}`} value={o.value} disabled={o.locked} className="mt-0.5" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span className={cn("text-muted-foreground", checked && "text-primary")}>{o.icon}</span>
                {o.label}
                {o.locked && <Badge variant="outline">Administrators</Badge>}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{o.description}</p>
            </div>
          </label>
        )
      })}
    </RadioGroup>
  )
}

function Dropzone({
  file,
  busy,
  onFile,
  onClear,
}: {
  file: File | null
  busy: boolean
  onFile: (file: File | undefined) => void
  onClear: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    onFile(e.dataTransfer.files[0])
  }
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
      className={cn(
        "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors",
        dragging ? "border-primary bg-primary/5" : "border-border bg-muted/20",
      )}
    >
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        aria-label="CSV file to import"
        data-testid="import-file"
        onChange={(e) => {
          onFile(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      <div className="grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
        <FileSpreadsheet className="size-6" />
      </div>
      {file ? (
        <div className="space-y-1">
          <p className="font-medium">{file.name}</p>
          <p className="text-xs text-muted-foreground">{formatBytes(file.size)}</p>
        </div>
      ) : (
        <div className="space-y-1">
          <p className="font-medium">Drop a CSV file here</p>
          <p className="text-xs text-muted-foreground">Excel sheets: save as “CSV UTF-8” first.</p>
        </div>
      )}
      <div className="flex gap-2">
        <Button type="button" variant={file ? "outline" : "default"} onClick={() => input.current?.click()} disabled={busy}>
          <FileUp /> {file ? "Choose another file" : "Browse files"}
        </Button>
        {file && (
          <Button type="button" variant="ghost" onClick={onClear} disabled={busy}>
            Clear
          </Button>
        )}
      </div>
    </div>
  )
}

function ImportError({ error }: { error: ApiError }) {
  const details = Array.isArray(error.details) ? (error.details as { field?: string; message?: string }[]) : []
  return (
    <Alert variant="destructive">
      <CircleAlert />
      <AlertTitle>{error.message}</AlertTitle>
      {details.length > 0 && (
        <AlertDescription>
          <ul className="list-disc space-y-0.5 pl-4">
            {details.map((d, i) => (
              <li key={`${d.field}-${i}`}>
                {d.field && <span className="font-medium">{fieldName(d.field)}: </span>}
                {d.message}
              </li>
            ))}
          </ul>
        </AlertDescription>
      )}
    </Alert>
  )
}

function SummaryTiles({ result }: { result: ImportResult }) {
  const s = result.summary
  const tiles: { label: string; value: number; className?: string }[] = [
    { label: "Rows", value: s.total },
    { label: "New", value: s.create, className: "text-success" },
    { label: "Updates", value: s.update, className: "text-info" },
    { label: "No change", value: s.unchanged, className: "text-muted-foreground" },
    { label: "Skipped", value: s.errors, className: s.errors ? "text-destructive" : undefined },
    { label: "With warnings", value: s.warnings, className: s.warnings ? "text-warning-foreground dark:text-warning" : undefined },
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-xl border bg-muted/20 p-3">
          <dt className="text-xs text-muted-foreground">{t.label}</dt>
          <dd className={cn("font-heading text-2xl font-bold tabular", t.className)}>{formatNumber(t.value)}</dd>
        </div>
      ))}
    </dl>
  )
}

function ColumnChips({ result }: { result: ImportResult }) {
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-muted-foreground">Recognised</span>
        {result.columns.map((c) => (
          <Badge key={c} variant="secondary" className="font-normal">
            {fieldName(c)}
          </Badge>
        ))}
      </div>
      {result.ignored_columns.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-muted-foreground">Ignored</span>
          {result.ignored_columns.map((c) => (
            <Badge key={c} variant="outline" className="font-normal text-muted-foreground">
              {c}
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

function RowsTable({ rows, mode }: { rows: ImportRow[]; mode: ImportMode }) {
  const [filter, setFilter] = useState<Filter>("all")
  const [limit, setLimit] = useState(PAGE)
  const errors = rows.filter((r) => r.errors.length).length
  const warnings = rows.filter((r) => !r.errors.length && r.warnings.length).length
  const shown = useMemo(
    () =>
      rows.filter((r) =>
        filter === "errors" ? r.errors.length > 0 : filter === "warnings" ? !r.errors.length && r.warnings.length > 0 : true,
      ),
    [rows, filter],
  )
  return (
    <div className="space-y-3">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={filter}
        onValueChange={(v) => v && setFilter(v as Filter)}
        aria-label="Show rows"
      >
        <ToggleGroupItem value="all">
          <ListChecks /> All {rows.length}
        </ToggleGroupItem>
        <ToggleGroupItem value="errors" disabled={!errors}>
          <CircleAlert /> Errors {errors}
        </ToggleGroupItem>
        <ToggleGroupItem value="warnings" disabled={!warnings}>
          <TriangleAlert /> Warnings {warnings}
        </ToggleGroupItem>
      </ToggleGroup>
      {shown.length === 0 ? (
        <EmptyState title="No rows to show" />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-14 text-xs">Row</TableHead>
                <TableHead className="text-xs">Tender</TableHead>
                <TableHead className="text-xs">Closes</TableHead>
                <TableHead className="text-xs">Result</TableHead>
                <TableHead className="min-w-64 text-xs">Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.slice(0, limit).map((r) => (
                <TableRow key={r.row} data-testid="import-row" className="align-top">
                  <TableCell className="text-xs text-muted-foreground tabular">{r.row}</TableCell>
                  <TableCell className="max-w-80 whitespace-normal">
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {r.reference_no ?? "—"}
                      {r.state_code && ` · ${r.state_code}`}
                    </p>
                    {r.tender_id && r.action !== "error" ? (
                      <Link
                        to={mode === "draft" ? `/manage/tenders/${r.tender_id}/edit` : `/tenders/${r.tender_id}`}
                        className="line-clamp-2 font-medium hover:text-primary hover:underline"
                      >
                        {r.title}
                      </Link>
                    ) : (
                      <p className="line-clamp-2 font-medium">{r.title ?? "—"}</p>
                    )}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{r.bid_submission_end ? formatDateTime(r.bid_submission_end) : "—"}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <ToneBadge tone={ACTION[r.action].tone}>{ACTION[r.action].label}</ToneBadge>
                      {r.status && r.action !== "error" && <TenderStatusBadge status={r.status} />}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <ul className="space-y-0.5 text-xs">
                      {r.errors.map((e, i) => (
                        <li key={`e${i}`} className="flex gap-1.5 text-destructive">
                          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-label="Error" />
                          <span>
                            <span className="font-medium">{fieldName(e.field)}:</span> {e.message}
                          </span>
                        </li>
                      ))}
                      {r.warnings.map((w, i) => (
                        <li key={`w${i}`} className="flex gap-1.5 text-warning-foreground dark:text-warning">
                          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-label="Warning" />
                          <span>
                            <span className="font-medium">{fieldName(w.field)}:</span> {w.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {shown.length > limit && (
        <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
          <ChevronDown /> Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}
        </Button>
      )}
    </div>
  )
}

function ColumnsHelp() {
  const [open, setOpen] = useState(false)
  const columns = useQuery({
    queryKey: ["import-columns"],
    queryFn: ({ signal }) => http.get<ImportColumn[]>("/tenders/import/columns", undefined, signal),
    enabled: open,
    staleTime: Infinity,
  })
  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CardHeader>
          <CollapsibleTrigger asChild>
            <button type="button" className="flex w-full items-center justify-between gap-2 text-left">
              <CardTitle className="text-base">Recognised columns</CardTitle>
              <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
            </button>
          </CollapsibleTrigger>
          <CardDescription>
            Required for listings: reference, title, buyer, state and closing date. Drafts need only reference and title.
          </CardDescription>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-3 text-sm">
            {columns.isLoading && <Spinner />}
            {columns.data?.map((c) => (
              <div key={c.field}>
                <p className="flex items-center gap-1.5 font-medium">
                  {fieldName(c.field)}
                  {c.required_for.includes("listing") && <Badge variant="outline" className="h-4 px-1 text-[10px]">required</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">{c.aliases.join(" · ")}</p>
              </div>
            ))}
            <p className="flex gap-1.5 text-xs text-muted-foreground">
              <ExternalLink className="mt-0.5 size-3.5 shrink-0" />
              Amounts may be written ₹1,25,00,000, 1.25 Cr or 50 Lakh; dates as 24-Dec-2026 03:00 PM or 24/12/2026.
            </p>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
