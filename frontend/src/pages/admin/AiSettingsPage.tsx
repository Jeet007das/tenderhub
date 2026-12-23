import { useMemo } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Bot, Loader2, RotateCcw, Save, Star, Wrench } from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"

import { AiUsagePanel } from "@/components/admin/AiUsagePanel"
import { Section } from "@/components/admin/bits"
import { MODEL_CATALOG, PROVIDER_LABELS } from "@/components/admin/constants"
import type { AiSettings } from "@/components/admin/types"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState } from "@/components/common/States"
import { NumberField, SwitchField, TextareaField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldGroup } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Slider } from "@/components/ui/slider"
import { ApiError, http } from "@/lib/api"
import type { AiModel } from "@/lib/types"
import { cn } from "@/lib/utils"

const SETTINGS_KEY = ["admin", "ai-settings"] as const

export default function AiSettingsPage() {
  const qc = useQueryClient()
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => http.get<AiSettings>("/ai/admin/settings") })
  const live = useQuery({ queryKey: ["ai", "models"], queryFn: () => http.get<AiModel[]>("/ai/models"), retry: false })
  const form = useForm<AiSettings>({ values: settings.data })
  const [enabled, def, temperature] = useWatch({ control: form.control, name: ["enabled_model_keys", "default_model_key", "temperature"] })
  const models = useMemo(() => {
    const known = new Map(MODEL_CATALOG.map((m) => [m.key, m]))
    for (const m of live.data ?? []) if (!known.has(m.key)) known.set(m.key, { key: m.key, label: m.label, provider: m.provider, supports_tools: m.supports_tools })
    for (const k of settings.data?.enabled_model_keys ?? []) if (!known.has(k)) known.set(k, { key: k, label: k, provider: "unknown", supports_tools: false })
    return [...known.values()]
  }, [live.data, settings.data])
  const available = new Set((live.data ?? []).map((m) => m.key))

  const save = useMutation({
    mutationFn: (v: AiSettings) =>
      http.put<AiSettings>("/ai/admin/settings", { ...v, system_prompt_extra: v.system_prompt_extra?.trim() || null }),
    onSuccess: (s) => {
      qc.setQueryData(SETTINGS_KEY, s)
      void qc.invalidateQueries({ queryKey: ["ai", "models"] })
      toast.success("AI settings saved")
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save AI settings"),
  })
  const submit = form.handleSubmit((v) => {
    if (!v.enabled_model_keys.length) return toast.error("Enable at least one model")
    if (!v.enabled_model_keys.includes(v.default_model_key)) return toast.error("The default model must be enabled")
    save.mutate(v)
  })
  const toggleModel = (key: string, on: boolean) => {
    const next = on ? [...(enabled ?? []), key] : (enabled ?? []).filter((k) => k !== key)
    form.setValue("enabled_model_keys", next, { shouldDirty: true })
    if (!on && def === key && next.length) form.setValue("default_model_key", next[0], { shouldDirty: true })
  }

  return (
    <>
      <PageHeader
        eyebrow="AI"
        title="AI settings"
        description="Choose which models the assistant may use and how it behaves. Applies to new messages immediately."
        actions={
          <>
            <Button variant="ghost" onClick={() => form.reset()} disabled={!form.formState.isDirty}>
              <RotateCcw /> Discard
            </Button>
            <Button onClick={submit} disabled={!form.formState.isDirty || save.isPending}>
              {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save settings
            </Button>
          </>
        }
      />
      {settings.isError ? (
        <ErrorState error={settings.error} onRetry={() => settings.refetch()} />
      ) : settings.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : (
        <form onSubmit={submit} className="mb-10 grid gap-6 lg:grid-cols-2">
          <Section title="Models" description="Enabled models appear in the chat model picker. Star sets the default.">
            <ul className="space-y-2">
              {models.map((m) => {
                const on = enabled?.includes(m.key) ?? false
                const isDefault = def === m.key
                return (
                  <li key={m.key} className={cn("flex items-center gap-3 rounded-lg border p-3 transition-colors", on && "border-primary/30 bg-primary/5")}>
                    <Checkbox id={`model-${m.key}`} aria-label={`Enable ${m.label}`} checked={on} onCheckedChange={(v) => toggleModel(m.key, v === true)} />
                    <Label htmlFor={`model-${m.key}`} className="min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal">
                      <span className="flex items-center gap-2 font-medium">
                        <Bot className="size-4 text-muted-foreground" /> {m.label}
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="font-mono">{m.key}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {PROVIDER_LABELS[m.provider] ?? m.provider}
                        </Badge>
                        {m.supports_tools ? (
                          <Badge variant="outline" className="gap-0.5 text-[10px]">
                            <Wrench className="size-2.5" /> tools
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground">
                            no tools
                          </Badge>
                        )}
                        {live.isSuccess && on && !available.has(m.key) && (
                          <Badge variant="outline" className="border-warning/40 text-[10px] text-warning">
                            provider unavailable
                          </Badge>
                        )}
                      </span>
                    </Label>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={!on}
                      aria-pressed={isDefault}
                      aria-label={isDefault ? `${m.label} is the default` : `Make ${m.label} the default`}
                      onClick={() => form.setValue("default_model_key", m.key, { shouldDirty: true })}
                    >
                      <Star className={cn(isDefault && "fill-saffron text-saffron")} />
                    </Button>
                  </li>
                )
              })}
            </ul>
          </Section>
          <Section title="Behaviour" description="Generation and retrieval parameters.">
            <FieldGroup>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="temperature">Temperature</Label>
                  <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs tabular">{Number(temperature ?? 0).toFixed(2)}</span>
                </div>
                <Controller
                  control={form.control}
                  name="temperature"
                  render={({ field }) => (
                    <Slider id="temperature" aria-label="Temperature" min={0} max={1} step={0.05} value={[Number(field.value ?? 0)]} onValueChange={([v]) => field.onChange(v)} />
                  )}
                />
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Precise</span>
                  <span>Creative</span>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <NumberField control={form.control} name="max_tokens" label="Max output tokens" min={256} max={8192} step="1" />
                <NumberField control={form.control} name="top_k" label="Retrieved chunks (top-k)" min={1} max={20} step="1" />
              </div>
              <SwitchField
                control={form.control}
                name="allow_general_questions"
                label="Allow general questions"
                description="Off: the assistant only answers about tenders, bids and the knowledge base."
              />
              <TextareaField
                control={form.control}
                name="system_prompt_extra"
                label="Extra system instructions"
                description="Appended to the built-in prompt, e.g. tone or house rules. It can't override safety or access rules."
              />
            </FieldGroup>
          </Section>
        </form>
      )}
      <AiUsagePanel />
    </>
  )
}
