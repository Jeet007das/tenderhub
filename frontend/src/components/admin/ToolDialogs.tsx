import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, FileUp, Loader2, Play, Upload, XCircle } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ApiError, http } from "@/lib/api"
import type { McpTool } from "@/lib/types"
import { cn } from "@/lib/utils"

import { adminKeys } from "./hooks"
import { exampleArgs } from "./schema"
import type { ImportResult, ToolTestResult } from "./types"
import { parseImport } from "./utils"

export function JsonView({ value, className }: { value: unknown; className?: string }) {
  return (
    <pre className={cn("max-h-80 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all", className)}>
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  )
}

export function ToolTestDialog({ tool, onClose }: { tool: McpTool | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(tool)} onOpenChange={(o) => !o && onClose()}>
      {tool && <ToolTestBody key={tool.name} tool={tool} />}
    </Dialog>
  )
}

function ToolTestBody({ tool }: { tool: McpTool }) {
  const [args, setArgs] = useState(() => JSON.stringify(exampleArgs(tool.input_schema), null, 2))
  const [error, setError] = useState<string | null>(null)
  const run = useMutation({
    mutationFn: (a: unknown) => http.post<ToolTestResult>(`/mcp-tools/${tool.id}/test`, { arguments: a }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "The test call failed"),
  })
  const submit = () => {
    try {
      const parsed = JSON.parse(args)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Arguments must be a JSON object")
      setError(null)
      run.mutate(parsed)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Play className="size-4 text-primary" /> Test <span className="font-mono">{tool.name}</span>
          </DialogTitle>
          <DialogDescription>Runs the tool as you, against live data. Read-only.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="tool-args">Arguments (JSON)</Label>
            <Textarea id="tool-args" spellCheck={false} value={args} onChange={(e) => setArgs(e.target.value)} className="min-h-64 font-mono text-xs" aria-invalid={Boolean(error)} />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between">
              <Label>Result</Label>
              {run.data && (
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={run.data.ok ? "text-success" : "text-destructive"}>
                    {run.data.ok ? <CheckCircle2 /> : <XCircle />} {run.data.ok ? "OK" : "Failed"}
                  </Badge>
                  <span className="text-xs text-muted-foreground tabular">{run.data.duration_ms} ms</span>
                </div>
              )}
            </div>
            {run.isPending ? (
              <div className="grid h-64 place-items-center rounded-lg border text-sm text-muted-foreground">
                <Loader2 className="animate-spin" />
              </div>
            ) : run.data ? (
              <JsonView value={run.data.result} className="h-64 max-h-none" />
            ) : (
              <div className="grid h-64 place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">Run the tool to see its output.</div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={run.isPending}>
            {run.isPending ? <Loader2 className="animate-spin" /> : <Play />} Run
          </Button>
        </DialogFooter>
      </DialogContent>
    </>
  )
}

export function ImportToolsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const imp = useMutation({
    mutationFn: (tools: unknown[]) => http.post<ImportResult>("/mcp-tools/import", { tools }),
    onSuccess: (r) => {
      toast.success(`Imported: ${r.created} created, ${r.updated} updated`)
      void qc.invalidateQueries({ queryKey: adminKeys.tools })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Import failed"),
  })
  const close = (o: boolean) => {
    if (!o) {
      setText("")
      setError(null)
      imp.reset()
    }
    onOpenChange(o)
  }
  const submit = () => {
    try {
      setError(null)
      imp.mutate(parseImport(text))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="size-4 text-primary" /> Import tools
          </DialogTitle>
          <DialogDescription>Paste JSON or choose a file. Tools with an existing name are updated.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Button asChild variant="outline" size="sm">
            <label className="cursor-pointer">
              <FileUp /> Choose JSON file
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) setText(await f.text())
                }}
              />
            </label>
          </Button>
          <Textarea aria-label="Tools JSON" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"tools": [ … ]}' className="min-h-56 font-mono text-xs" />
          {error && <p className="text-xs text-destructive">{error}</p>}
          {imp.data && (
            <div className="rounded-lg border p-3 text-sm">
              <p>
                <strong>{imp.data.created}</strong> created, <strong>{imp.data.updated}</strong> updated, <strong>{imp.data.errors.length}</strong> errors.
              </p>
              {imp.data.errors.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-destructive">
                  {imp.data.errors.map((er, i) => (
                    <li key={i}>{typeof er === "string" ? er : `${er.name ? `${er.name}: ` : ""}${er.message}`}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Close
          </Button>
          <Button onClick={submit} disabled={!text.trim() || imp.isPending}>
            {imp.isPending ? <Loader2 className="animate-spin" /> : <Upload />} Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
