import { useMemo } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, Loader2, Save } from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { ComboboxField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ApiError, http } from "@/lib/api"
import type { McpTool } from "@/lib/types"

import { TOOL_PATH_HINTS, TOOL_SERVICES } from "./constants"
import { adminKeys, usePermissionGroups } from "./hooks"
import { EMPTY_SCHEMA, parseSchema, pathParams } from "./schema"
import { SchemaEditor } from "./SchemaEditor"

export const TOOL_NAME_RE = /^[a-z][a-z0-9_]{2,48}$/

const schema = z
  .object({
    name: z.string().trim().regex(TOOL_NAME_RE, "3–49 chars: lowercase letters, digits, underscores; start with a letter"),
    title: z.string().trim().min(3, "Give it a short title"),
    description: z.string().trim().min(10, "Describe when the model should use it (10+ chars)"),
    service: z.enum(["tender", "identity", "ai", "notification", "document"]),
    path_template: z.string().trim().startsWith("/", "Must start with /"),
    query_params: z.string(),
    input_schema: z.string(),
    required_permission: z.string().nullable(),
    enabled: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const { error } = parseSchema(v.input_schema)
    if (error) ctx.addIssue({ code: "custom", path: ["input_schema"], message: error })
  })
type Values = z.infer<typeof schema>

function toValues(t: McpTool | null): Values {
  return {
    name: t?.name ?? "",
    title: t?.title ?? "",
    description: t?.description ?? "",
    service: (t?.service as Values["service"]) ?? "tender",
    path_template: t?.path_template ?? "/tenders/",
    query_params: (t?.query_params ?? []).join(", "),
    input_schema: JSON.stringify(t?.input_schema ?? EMPTY_SCHEMA, null, 2),
    required_permission: t?.required_permission ?? "tender.view",
    enabled: t?.enabled ?? true,
  }
}

const splitList = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean)

/** `tool === undefined` → closed; `null` → create. */
export function ToolEditor({ tool, onClose }: { tool: McpTool | null | undefined; onClose: () => void }) {
  const qc = useQueryClient()
  const groups = usePermissionGroups()
  const form = useForm<Values>({ resolver: zodResolver(schema), values: toValues(tool ?? null) })
  const [service, path, query, schemaText] = useWatch({ control: form.control, name: ["service", "path_template", "query_params", "input_schema"] })
  const hints = TOOL_PATH_HINTS[service] ?? []
  const warnings = useMemo(() => {
    const allowed = TOOL_PATH_HINTS[service] ?? []
    const out: string[] = []
    const props = Object.keys(parseSchema(schemaText).schema?.properties ?? {})
    const missing = [...pathParams(path), ...splitList(query)].filter((p) => !props.includes(p))
    if (missing.length) out.push(`Not declared in the schema: ${[...new Set(missing)].join(", ")}`)
    if (allowed.length && !allowed.some((h) => path.startsWith(h))) out.push(`“${path}” isn't under an allowed ${service} prefix; the server will reject it.`)
    return out
  }, [schemaText, path, query, service])
  const permissionOptions = (groups.data ?? []).flatMap((g) => g.permissions.map((p) => ({ value: p.code, label: p.code, hint: g.module })))

  const save = useMutation({
    mutationFn: (v: Values) => {
      const body = {
        name: v.name,
        title: v.title,
        description: v.description,
        service: v.service,
        method: "GET",
        path_template: v.path_template,
        query_params: splitList(v.query_params),
        input_schema: JSON.parse(v.input_schema),
        required_permission: v.required_permission || null,
        enabled: v.enabled,
      }
      return tool ? http.patch<McpTool>(`/mcp-tools/${tool.id}`, body) : http.post<McpTool>("/mcp-tools", body)
    },
    onSuccess: (t) => {
      toast.success(tool ? `Saved ${t.name}` : `Created ${t.name}`)
      void qc.invalidateQueries({ queryKey: adminKeys.tools })
      onClose()
    },
    onError: (e) => {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors())) form.setError(k as "name", { message: m })
      toast.error(e instanceof ApiError ? e.message : "Couldn't save the tool")
    },
  })

  return (
    <Sheet open={tool !== undefined} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{tool ? `Edit ${tool.name}` : "New custom tool"}</SheetTitle>
          <SheetDescription>Custom tools are read-only GET calls to a TenderHub service, made with the caller's own token so RBAC still applies.</SheetDescription>
        </SheetHeader>
        <form id="tool-form" noValidate className="px-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="name" label="Name" required placeholder="tenders_by_state" disabled={Boolean(tool)} description="What the model calls." />
              <TextField control={form.control} name="title" label="Title" required placeholder="Tenders by state" />
            </div>
            <TextareaField control={form.control} name="description" label="Description" required description="The model reads this to decide when to call the tool." />
            <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
              <SelectField control={form.control} name="service" label="Service" required options={TOOL_SERVICES} />
              <Controller
                control={form.control}
                name="path_template"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="tool-path">
                      GET path<span className="text-destructive">*</span>
                    </FieldLabel>
                    <Input id="tool-path" {...field} className="font-mono text-sm" placeholder="/tenders/{tender_id}" aria-invalid={fieldState.invalid} />
                    <FieldDescription className="flex flex-wrap items-center gap-1">
                      Allowed:
                      {hints.map((h) => (
                        <button key={h} type="button" onClick={() => form.setValue("path_template", h, { shouldDirty: true })}>
                          <Badge variant="outline" className="cursor-pointer font-mono text-[10px] hover:bg-muted">
                            {h}
                          </Badge>
                        </button>
                      ))}
                    </FieldDescription>
                    <FieldError errors={[fieldState.error]} />
                  </Field>
                )}
              />
            </div>
            <TextField control={form.control} name="query_params" label="Query parameters" placeholder="state, domain, limit" description="Arguments sent as ?key=value. Path {placeholders} are filled automatically." />
            <Controller
              control={form.control}
              name="input_schema"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="tool-schema">Input schema</FieldLabel>
                  <SchemaEditor id="tool-schema" value={field.value} onChange={field.onChange} />
                </Field>
              )}
            />
            {warnings.length > 0 && (
              <div role="alert" className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
                {warnings.map((w) => (
                  <p key={w} className="flex gap-1.5">
                    <AlertTriangle className="size-3.5 shrink-0 text-warning" /> {w}
                  </p>
                ))}
              </div>
            )}
            {permissionOptions.length > 0 ? (
              <ComboboxField control={form.control} name="required_permission" label="Required permission" options={permissionOptions} description="Callers without it won't see the tool." />
            ) : (
              <TextField control={form.control} name="required_permission" label="Required permission" placeholder="tender.view" />
            )}
            <SwitchField control={form.control} name="enabled" label="Enabled" description="Listed to MCP clients and the in-app assistant." />
          </FieldGroup>
        </form>
        <SheetFooter className="flex-row justify-end">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="tool-form" disabled={save.isPending}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} {tool ? "Save tool" : "Create tool"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
