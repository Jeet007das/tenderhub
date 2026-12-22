import { useMemo, useState } from "react"
import { AlertCircle, CheckCircle2, Plus, X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

import { addParam, PARAM_TYPES, parseSchema, removeParam } from "./schema"

/** JSON Schema textarea with live validation and a small "add parameter" builder. */
export function SchemaEditor({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const { schema, error } = useMemo(() => parseSchema(value), [value])
  const [name, setName] = useState("")
  const [type, setType] = useState("string")
  const [desc, setDesc] = useState("")
  const [required, setRequired] = useState(false)
  const nameOk = /^[a-z_][a-z0-9_]*$/.test(name)
  const add = () => {
    if (!schema || !nameOk) return
    onChange(JSON.stringify(addParam(schema, { name, type, description: desc.trim(), required }), null, 2))
    setName("")
    setDesc("")
    setRequired(false)
  }
  const props = schema ? Object.entries(schema.properties) : []
  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-muted/30 p-3">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Add a parameter</p>
        <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
          <Input aria-label="Parameter name" placeholder="name, e.g. state_code" value={name} onChange={(e) => setName(e.target.value)} className="h-8 font-mono text-xs" />
          <Select value={type} onValueChange={setType}>
            <SelectTrigger size="sm" aria-label="Parameter type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PARAM_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input aria-label="Parameter description" placeholder="Description the model will read" value={desc} onChange={(e) => setDesc(e.target.value)} className="h-8 text-xs" />
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-normal">
              <Checkbox checked={required} onCheckedChange={(v) => setRequired(v === true)} /> Required
            </Label>
            <Button type="button" size="sm" variant="secondary" disabled={!schema || !nameOk} onClick={add}>
              <Plus /> Add
            </Button>
          </div>
        </div>
        {props.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {props.map(([k, v]) => (
              <Badge key={k} variant="outline" className="gap-1 bg-background font-mono">
                {k}
                <span className="text-muted-foreground">: {String(v.type ?? "any")}</span>
                {schema?.required?.includes(k) && <span className="text-destructive">*</span>}
                <button type="button" aria-label={`Remove ${k}`} onClick={() => schema && onChange(JSON.stringify(removeParam(schema, k), null, 2))}>
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>
      <Textarea
        id={id}
        aria-label="Input schema (JSON)"
        aria-invalid={Boolean(error)}
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn("min-h-56 font-mono text-xs leading-relaxed", error && "border-destructive")}
      />
      <p role="status" className={cn("flex items-center gap-1.5 text-xs", error ? "text-destructive" : "text-success")}>
        {error ? <AlertCircle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
        {error ?? `Valid schema · ${props.length} parameter(s)`}
      </p>
    </div>
  )
}
