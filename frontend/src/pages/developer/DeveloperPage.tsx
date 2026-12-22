// Personal API tokens and MCP access: create a token (shown once), connect Claude Desktop or
// Claude Code to the TenderHub MCP server, and see which tools your role can call.
import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, Check, Copy, KeyRound, Plug, Plus, ShieldCheck, Terminal, Trash2, Wrench } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { DataTable, type Column } from "@/components/common/DataTable"
import { PageHeader } from "@/components/common/PageHeader"
import { EmptyState, ErrorState } from "@/components/common/States"
import { TextField } from "@/components/forms/fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RadioCardsField } from "@/components/wizard/RadioCardsField"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDate, fromNow } from "@/lib/format"
import type { ApiToken, McpTool } from "@/lib/types"
import { cn } from "@/lib/utils"

interface ConnectionInfo {
  mcp_url: string
  claude_desktop_config: unknown
  claude_code_command: string
}

const PLACEHOLDER = "th_pat_YOUR_TOKEN"

/** Built-in MCP tools and the permission each needs (API contract §9). */
const BUILTIN: { name: string; description: string; permission: string; readOnly: boolean }[] = [
  { name: "search_tenders", description: "Search published tenders by text, state, domain, value and deadline.", permission: "tender.view", readOnly: true },
  { name: "get_tender", description: "Full details of one tender by id or reference number.", permission: "tender.view", readOnly: true },
  { name: "tender_metrics", description: "Counts and values grouped by state, domain, status or month.", permission: "dashboard.view", readOnly: true },
  { name: "closing_soon", description: "Tenders closing within N days.", permission: "tender.view", readOnly: true },
  { name: "list_states", description: "All states and union territories with districts.", permission: "tender.view", readOnly: true },
  { name: "list_domains", description: "Procurement domains and their categories.", permission: "tender.view", readOnly: true },
  { name: "my_bids", description: "Your organisation's bids and their status.", permission: "bid.view_own", readOnly: true },
  { name: "market_insights", description: "Awarded prices, discounts and top winners.", permission: "analytics.market", readOnly: true },
  { name: "tender_clarifications", description: "Questions and answers on a tender.", permission: "tender.view", readOnly: true },
  { name: "add_to_watchlist", description: "Add a tender to your watchlist.", permission: "tender.view", readOnly: false },
]

function buildConnection(origin: string): ConnectionInfo {
  const mcp_url = `${origin}/mcp`
  return {
    mcp_url,
    claude_desktop_config: {
      mcpServers: {
        tenderhub: {
          command: "npx",
          args: ["-y", "mcp-remote", mcp_url, "--header", "Authorization: Bearer ${TENDERHUB_TOKEN}"],
          env: { TENDERHUB_TOKEN: PLACEHOLDER },
        },
      },
    },
    claude_code_command: `claude mcp add --transport http tenderhub ${mcp_url} --header "Authorization: Bearer ${PLACEHOLDER}"`,
  }
}

function withToken(text: string, token?: string | null) {
  return token ? text.replaceAll(PLACEHOLDER, token).replace(/th_pat_\.\.\.|<token>|<your-token>/g, token) : text
}

function CopyButton({ value, label = "Copy", className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      type="button"
      size="xs"
      variant="secondary"
      className={className}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setDone(true)
          window.setTimeout(() => setDone(false), 1600)
        } catch {
          toast.error("Couldn't copy. Select the text and copy it manually.")
        }
      }}
    >
      {done ? <Check /> : <Copy />} {done ? "Copied" : label}
    </Button>
  )
}

function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border bg-muted/50">
      <div className="flex items-center justify-between border-b bg-muted/60 px-3 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <CopyButton value={code} label={`Copy ${label}`} />
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  )
}

const tokenSchema = z.object({
  name: z.string().trim().min(3, "Name it after where it's used, e.g. “Claude Desktop on laptop”").max(60),
  expires_in_days: z.union([z.literal(30), z.literal(90), z.literal(365)]),
})

export default function DeveloperPage() {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [createOpen, setCreateOpen] = useState(false)
  const [revealed, setRevealed] = useState<ApiToken | null>(null)

  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => http.get<ApiToken[]>("/tokens") })
  const connection = useQuery({
    queryKey: ["mcp", "connection-info"],
    queryFn: async () => {
      try {
        return await http.get<ConnectionInfo>("/mcp-tools/connection-info")
      } catch (e) {
        // Only tool managers can read it; everyone else gets the same info built locally.
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return buildConnection(window.location.origin)
        throw e
      }
    },
    retry: false,
  })
  const tools = useQuery({ queryKey: ["mcp", "tools"], queryFn: () => http.get<McpTool[]>("/mcp-tools"), enabled: can("tools.manage"), retry: false })

  const form = useForm<z.infer<typeof tokenSchema>>({ resolver: zodResolver(tokenSchema), defaultValues: { name: "", expires_in_days: 90 } })
  const create = form.handleSubmit(async (v) => {
    try {
      const t = await http.post<ApiToken>("/tokens", { name: v.name.trim(), expires_in_days: v.expires_in_days })
      setCreateOpen(false)
      form.reset({ name: "", expires_in_days: 90 })
      setRevealed(t)
      void qc.invalidateQueries({ queryKey: ["tokens"] })
    } catch (e) {
      if (e instanceof ApiError) {
        const fe = e.fieldErrors()
        if (fe.name) form.setError("name", { message: fe.name })
      }
      toast.error(e instanceof ApiError ? e.message : "Couldn't create the token")
    }
  })

  const conn = connection.data
  const desktopJson = conn ? (typeof conn.claude_desktop_config === "string" ? conn.claude_desktop_config : JSON.stringify(conn.claude_desktop_config, null, 2)) : ""

  const available = tools.data
    ? tools.data.filter((t) => t.enabled).map((t) => ({ name: t.name, description: t.description || t.title, permission: t.required_permission ?? "—", readOnly: t.read_only, custom: t.source === "custom" }))
    : BUILTIN.filter((t) => can(t.permission)).map((t) => ({ ...t, custom: false }))

  const columns: Column<ApiToken>[] = [
    {
      key: "name",
      header: "Token",
      cell: (t) => (
        <div className="space-y-0.5">
          <p className="font-medium">{t.name}</p>
          <p className="font-mono text-xs text-muted-foreground">{t.prefix}…</p>
        </div>
      ),
    },
    { key: "created", header: "Created", cell: (t) => <span className="text-sm">{formatDate(t.created_at)}</span> },
    {
      key: "used",
      header: "Last used",
      cell: (t) => <span className="text-sm text-muted-foreground">{t.last_used_at ? fromNow(t.last_used_at) : "Never"}</span>,
    },
    {
      key: "expires",
      header: "Expires",
      cell: (t) => {
        if (!t.expires_at) return <span className="text-sm text-muted-foreground">Never</span>
        const expired = new Date(t.expires_at) < new Date()
        return <span className={cn("text-sm", expired && "text-destructive")}>{expired ? "Expired" : formatDate(t.expires_at)}</span>
      },
    },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      className: "text-right",
      cell: (t) => (
        <ConfirmDialog
          title={`Revoke “${t.name}”?`}
          description="Anything using this token stops working immediately."
          confirmLabel="Revoke"
          destructive
          onConfirm={async () => {
            try {
              await http.del(`/tokens/${t.id}`)
              toast.success("Token revoked")
              await qc.invalidateQueries({ queryKey: ["tokens"] })
            } catch (e) {
              toast.error(e instanceof ApiError ? e.message : "Couldn't revoke the token")
            }
          }}
          trigger={
            <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
              <Trash2 /> Revoke
            </Button>
          }
        />
      ),
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Developers"
        title="API & MCP"
        description="Connect Claude and other MCP clients to TenderHub with a personal token. Every call runs with your permissions."
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="size-5 text-primary" /> Personal access tokens
              </CardTitle>
              <CardDescription>Tokens start with th_pat_. Treat them like passwords.</CardDescription>
              <CardAction>
                <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                  <DialogTrigger asChild>
                    <Button>
                      <Plus /> New token
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-lg">
                    <form onSubmit={create} noValidate className="space-y-4">
                      <DialogHeader>
                        <DialogTitle>Create a token</DialogTitle>
                        <DialogDescription>It can do anything your account can, through the API and MCP.</DialogDescription>
                      </DialogHeader>
                      <TextField control={form.control} name="name" label="Name" required placeholder="Claude Desktop on my laptop" />
                      <RadioCardsField
                        control={form.control}
                        name="expires_in_days"
                        label="Expires after"
                        columns={3}
                        options={[
                          { value: 30, label: "30 days" },
                          { value: 90, label: "90 days", description: "Recommended" },
                          { value: 365, label: "1 year" },
                        ]}
                      />
                      <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                          Cancel
                        </Button>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                          {form.formState.isSubmitting && <Spinner />} Create token
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </CardAction>
            </CardHeader>
            <CardContent>
              {tokens.error ? (
                <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
              ) : (
                <DataTable
                  columns={columns}
                  rows={tokens.data}
                  rowKey={(t) => t.id}
                  loading={tokens.isLoading}
                  empty={<EmptyState icon={<KeyRound />} title="No tokens yet" description="Create one to connect an MCP client or script." />}
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Wrench className="size-5 text-primary" /> Tools you can call
              </CardTitle>
              <CardDescription>
                {tools.data ? "Every enabled tool, built-in and custom." : "Built-in tools allowed by your role. Admins can add custom tools in Tool Builder."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {tools.isLoading ? (
                <div className="grid gap-2 md:grid-cols-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-20" />
                  ))}
                </div>
              ) : available.length === 0 ? (
                <EmptyState title="No tools available" description="Your role doesn't include any MCP tools yet." />
              ) : (
                <ul className="grid gap-2 md:grid-cols-2">
                  {available.map((t) => (
                    <li key={t.name} className="rounded-xl border bg-card p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="font-mono text-sm font-semibold">{t.name}</code>
                        {!t.readOnly && <Badge variant="outline" className="border-warning/40 text-warning-foreground dark:text-warning">writes</Badge>}
                        {t.custom && <Badge variant="secondary">custom</Badge>}
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
                      <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">{t.permission}</p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="self-start xl:sticky xl:top-20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plug className="size-5 text-primary" /> Connect an MCP client
            </CardTitle>
            <CardDescription>Streamable HTTP, authenticated with your token.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {connection.isLoading ? (
              <Skeleton className="h-64" />
            ) : connection.error || !conn ? (
              <ErrorState error={connection.error} onRetry={() => void connection.refetch()} />
            ) : (
              <>
                <div className="flex items-center gap-2 rounded-xl border bg-muted/40 p-2 pl-3">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs">{conn.mcp_url}</code>
                  <CopyButton value={conn.mcp_url} label="Copy URL" />
                </div>
                <Tabs defaultValue="code">
                  <TabsList className="w-full">
                    <TabsTrigger value="code">
                      <Terminal /> Claude Code
                    </TabsTrigger>
                    <TabsTrigger value="desktop">Claude Desktop</TabsTrigger>
                  </TabsList>
                  <TabsContent value="code" className="space-y-2 pt-2">
                    <p className="text-sm text-muted-foreground">Run this in a terminal, with your token in place of the placeholder.</p>
                    <CodeBlock label="command" code={conn.claude_code_command} />
                  </TabsContent>
                  <TabsContent value="desktop" className="space-y-2 pt-2">
                    <p className="text-sm text-muted-foreground">
                      Add this to <code className="font-mono text-xs">claude_desktop_config.json</code>, then restart Claude Desktop.
                    </p>
                    <CodeBlock label="claude_desktop_config.json" code={desktopJson} />
                  </TabsContent>
                </Tabs>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> Tools run as you: they see only what your role allows, and
                  every call is audited.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={Boolean(revealed)} onOpenChange={(o) => !o && setRevealed(null)}>
        <DialogContent className="sm:max-w-xl" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Check className="size-5 text-success" /> Token created
            </DialogTitle>
            <DialogDescription>{revealed?.name}</DialogDescription>
          </DialogHeader>
          <Alert className="border-warning/30 bg-warning/10">
            <AlertTriangle className="text-warning-foreground dark:text-warning" />
            <AlertTitle>Copy it now. You won't see it again.</AlertTitle>
            <AlertDescription>Store it in a password manager or your MCP client's config.</AlertDescription>
          </Alert>
          {revealed?.token && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-xl border bg-muted/50 p-2 pl-3">
                <code className="min-w-0 flex-1 break-all font-mono text-xs" data-testid="revealed-token">
                  {revealed.token}
                </code>
                <CopyButton value={revealed.token} label="Copy token" />
              </div>
              {conn && <CodeBlock label="Claude Code command with this token" code={withToken(conn.claude_code_command, revealed.token)} />}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setRevealed(null)}>I've saved it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
