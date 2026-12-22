import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Blocks, Download, Pencil, Play, Plug, Plus, Search, Terminal, Trash2, Upload, Wrench } from "lucide-react"
import { toast } from "sonner"

import { CopyButton, Section } from "@/components/admin/bits"
import { adminKeys } from "@/components/admin/hooks"
import { ImportToolsDialog, JsonView, ToolTestDialog } from "@/components/admin/ToolDialogs"
import { ToolEditor } from "@/components/admin/ToolEditor"
import type { ConnectionInfo } from "@/components/admin/types"
import { downloadText } from "@/components/admin/csv"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { ToneBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ApiError, http } from "@/lib/api"
import { formatNumber, fromNow } from "@/lib/format"
import type { McpTool } from "@/lib/types"
import { cn } from "@/lib/utils"

function ToolCard({
  tool,
  onToggle,
  onEdit,
  onTest,
  onDelete,
}: {
  tool: McpTool
  onToggle: (on: boolean) => void
  onEdit?: () => void
  onTest?: () => void
  onDelete?: () => Promise<unknown>
}) {
  const params = Object.keys((tool.input_schema?.properties as object) ?? {})
  return (
    <Card data-testid={`tool-${tool.name}`} className={cn("card-hover gap-0", !tool.enabled && "bg-muted/30")}>
      <CardContent className="flex h-full flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{tool.title || tool.name}</p>
            <p className="truncate font-mono text-xs text-primary">{tool.name}</p>
          </div>
          <Switch aria-label={`${tool.enabled ? "Disable" : "Enable"} ${tool.name}`} checked={tool.enabled} onCheckedChange={onToggle} />
        </div>
        <p className="line-clamp-3 flex-1 text-sm text-muted-foreground">{tool.description}</p>
        {tool.path_template && (
          <p className="truncate rounded-md bg-muted/60 px-2 py-1 font-mono text-[11px]">
            <span className="font-semibold text-success">{tool.method ?? "GET"}</span> {tool.service}:{tool.path_template}
          </p>
        )}
        <div className="flex flex-wrap gap-1">
          {tool.read_only ? <ToneBadge tone="success">Read-only</ToneBadge> : <ToneBadge tone="warning">Writes</ToneBadge>}
          {tool.required_permission && (
            <Badge variant="outline" className="font-mono text-[10px]">
              {tool.required_permission}
            </Badge>
          )}
          {params.slice(0, 4).map((p) => (
            <Badge key={p} variant="secondary" className="font-mono text-[10px]">
              {p}
            </Badge>
          ))}
          {params.length > 4 && <Badge variant="secondary">+{params.length - 4}</Badge>}
        </div>
        {(onEdit || onTest || onDelete) && (
          <div className="flex items-center gap-1 border-t pt-3">
            {onTest && (
              <Button size="sm" variant="outline" onClick={onTest}>
                <Play /> Test
              </Button>
            )}
            {onEdit && (
              <Button size="sm" variant="ghost" onClick={onEdit}>
                <Pencil /> Edit
              </Button>
            )}
            {onDelete && (
              <ConfirmDialog
                destructive
                title={`Delete ${tool.name}?`}
                description="MCP clients and the assistant lose this tool immediately."
                confirmLabel="Delete tool"
                onConfirm={onDelete}
                trigger={
                  <Button size="icon-sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" aria-label={`Delete ${tool.name}`}>
                    <Trash2 />
                  </Button>
                }
              />
            )}
            {tool.updated_at && !onDelete && <span className="ml-auto text-[11px] text-muted-foreground">Updated {fromNow(tool.updated_at)}</span>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ConnectionCard() {
  const info = useQuery({ queryKey: [...adminKeys.tools, "connection"], queryFn: () => http.get<ConnectionInfo>("/mcp-tools/connection-info"), staleTime: Infinity })
  const desktop = info.data ? JSON.stringify(info.data.claude_desktop_config, null, 2) : ""
  return (
    <Section
      title={
        <span className="flex items-center gap-2">
          <Plug className="size-4 text-primary" /> Connect an MCP client
        </span>
      }
      description="Use a personal API token (Settings → API tokens) as the bearer."
      className="h-fit"
    >
      {info.isError ? (
        <ErrorState error={info.error} onRetry={() => info.refetch()} />
      ) : info.isLoading ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="space-y-4 text-sm">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Server URL</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 font-mono text-xs">{info.data!.mcp_url}</code>
              <CopyButton value={info.data!.mcp_url} />
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <Terminal className="size-3.5" /> Claude Code
            </p>
            <code className="block rounded-md bg-muted px-2 py-1.5 font-mono text-xs break-all">{info.data!.claude_code_command}</code>
            <CopyButton value={info.data!.claude_code_command} label="Copy command" />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Claude Desktop config</p>
            <JsonView value={desktop} className="max-h-48" />
            <CopyButton value={desktop} label="Copy JSON" />
          </div>
        </div>
      )}
    </Section>
  )
}

export default function ToolsPage() {
  const qc = useQueryClient()
  const [q, setQ] = useState("")
  const [editing, setEditing] = useState<McpTool | null | undefined>(undefined)
  const [testing, setTesting] = useState<McpTool | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const tools = useQuery({ queryKey: adminKeys.tools, queryFn: () => http.get<McpTool[]>("/mcp-tools") })
  const all = tools.data ?? []
  const t = q.trim().toLowerCase()
  const match = (x: McpTool) => !t || `${x.name} ${x.title} ${x.description}`.toLowerCase().includes(t)
  const builtin = all.filter((x) => x.source === "builtin" && match(x))
  const custom = all.filter((x) => x.source === "custom" && match(x))

  const toggle = useMutation({
    mutationFn: ({ tool, enabled }: { tool: McpTool; enabled: boolean }) =>
      tool.source === "builtin" ? http.patch<McpTool>(`/mcp-tools/builtin/${tool.name}`, { enabled }) : http.patch<McpTool>(`/mcp-tools/${tool.id}`, { enabled }),
    onMutate: ({ tool, enabled }) => {
      const prev = qc.getQueryData<McpTool[]>(adminKeys.tools)
      qc.setQueryData<McpTool[]>(adminKeys.tools, (d) => d?.map((x) => (x.name === tool.name ? { ...x, enabled } : x)))
      return { prev }
    },
    onSuccess: (_r, { tool, enabled }) => toast.success(`${tool.name} ${enabled ? "enabled" : "disabled"}`),
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(adminKeys.tools, ctx.prev)
      toast.error(e instanceof ApiError ? e.message : "Couldn't update the tool")
    },
  })
  const remove = useMutation({
    mutationFn: (tool: McpTool) => http.del(`/mcp-tools/${tool.id}`),
    onSuccess: (_r, tool) => {
      toast.success(`Deleted ${tool.name}`)
      void qc.invalidateQueries({ queryKey: adminKeys.tools })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't delete the tool"),
  })
  const template = useMutation({
    mutationFn: () => http.get<unknown>("/mcp-tools/template"),
    onSuccess: (data) => downloadText("tenderhub_tools_template.json", JSON.stringify(data, null, 2), "application/json"),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't download the template"),
  })

  const grid = (items: McpTool[], isCustom: boolean) =>
    tools.isLoading ? (
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-48 rounded-xl" />
        ))}
      </div>
    ) : items.length === 0 ? (
      <EmptyState
        icon={isCustom ? <Blocks /> : <Wrench />}
        title={t ? "No tools match" : isCustom ? "No custom tools yet" : "No built-in tools"}
        description={isCustom && !t ? "Wrap any read-only TenderHub endpoint as an MCP tool, or import a JSON bundle." : undefined}
        action={
          isCustom && !t ? (
            <Button onClick={() => setEditing(null)}>
              <Plus /> New tool
            </Button>
          ) : undefined
        }
      />
    ) : (
      <div className="grid gap-4 md:grid-cols-2">
        {items.map((tool) => (
          <ToolCard
            key={tool.name}
            tool={tool}
            onToggle={(enabled) => toggle.mutate({ tool, enabled })}
            onEdit={isCustom ? () => setEditing(tool) : undefined}
            onTest={tool.id ? () => setTesting(tool) : undefined}
            onDelete={isCustom ? () => remove.mutateAsync(tool) : undefined}
          />
        ))}
      </div>
    )

  return (
    <>
      <PageHeader
        eyebrow="Developer"
        title="MCP tools"
        description="Tools exposed to Claude Desktop, Claude Code and the in-app assistant over the Model Context Protocol."
        actions={
          <>
            <Button variant="outline" onClick={() => template.mutate()} disabled={template.isPending}>
              <Download /> Template
            </Button>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload /> Import
            </Button>
            <Button onClick={() => setEditing(null)}>
              <Plus /> New tool
            </Button>
          </>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Built-in tools" value={formatNumber(all.filter((x) => x.source === "builtin").length)} loading={tools.isLoading} icon={<Wrench />} />
        <StatCard label="Custom tools" value={formatNumber(all.filter((x) => x.source === "custom").length)} loading={tools.isLoading} icon={<Blocks />} tone="saffron" />
        <StatCard label="Enabled" value={formatNumber(all.filter((x) => x.enabled).length)} loading={tools.isLoading} icon={<Plug />} tone="success" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0">
          {tools.isError ? (
            <ErrorState error={tools.error} onRetry={() => tools.refetch()} />
          ) : (
            <Tabs defaultValue="builtin">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <TabsList>
                  <TabsTrigger value="builtin">Built-in ({builtin.length})</TabsTrigger>
                  <TabsTrigger value="custom">Custom ({custom.length})</TabsTrigger>
                </TabsList>
                <div className="relative sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input aria-label="Search tools" placeholder="Search tools…" className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
              </div>
              <TabsContent value="builtin">{grid(builtin, false)}</TabsContent>
              <TabsContent value="custom">{grid(custom, true)}</TabsContent>
            </Tabs>
          )}
        </div>
        <ConnectionCard />
      </div>
      <ToolEditor tool={editing} onClose={() => setEditing(undefined)} />
      <ToolTestDialog tool={testing} onClose={() => setTesting(null)} />
      <ImportToolsDialog open={importOpen} onOpenChange={setImportOpen} />
    </>
  )
}
