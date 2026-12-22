import { useEffect } from "react"
import { Calculator, Gavel, Layers3, Trophy } from "lucide-react"
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form"

import { NumberField, SwitchField, TextField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

import { RadioCardsField } from "../RadioCardsField"
import { defaultCovers, type TenderFormValues } from "../schema"
import { Section } from "../Section"

export function EvaluationStep({ form, disabled }: { form: UseFormReturn<TenderFormValues>; disabled?: boolean }) {
  const { control } = form
  const { fields, replace } = useFieldArray({ control, name: "cover_details", keyName: "_key" })
  const [method, tech, fin] = useWatch({ control, name: ["evaluation_method", "tech_weight", "fin_weight"] })
  const sum = (tech ?? 0) + (fin ?? 0)

  // Typing the technical weight fills in the financial one.
  useEffect(() => {
    const sub = form.watch((v, { name, type }) => {
      if (name === "tech_weight" && type === "change" && v.tech_weight != null && v.tech_weight <= 100) {
        form.setValue("fin_weight", 100 - v.tech_weight, { shouldDirty: true, shouldValidate: true })
      }
    })
    return () => sub.unsubscribe()
  }, [form])

  const onCovers = (n: number) => {
    const current = form.getValues("cover_details")
    const next = defaultCovers(n).map((d, i) => (current[i] && n === current.length ? current[i] : d))
    replace(next)
    if (method === "qcbs" && n < 2) form.setValue("evaluation_method", "l1")
  }

  const onMethod = (m: string) => {
    if (m === "qcbs") {
      if (form.getValues("covers") < 2) {
        form.setValue("covers", 2)
        replace(defaultCovers(2))
      }
      if (form.getValues("tech_weight") == null) {
        form.setValue("tech_weight", 70, { shouldDirty: true })
        form.setValue("fin_weight", 30, { shouldDirty: true })
      }
    }
  }

  return (
    <div className="space-y-8">
      <Section title="Evaluation method" icon={<Trophy />} description="How the winning bid is chosen.">
        <RadioCardsField
          control={control}
          name="evaluation_method"
          label="Method"
          columns={3}
          disabled={disabled}
          onValueChange={onMethod}
          options={[
            {
              value: "l1",
              label: "L1 · Lowest price",
              icon: <Calculator className="size-4" />,
              description: "Lowest evaluated price among technically qualified bids.",
            },
            {
              value: "qcbs",
              label: "QCBS",
              icon: <Gavel className="size-4" />,
              badge: <Badge variant="secondary">Consultancy</Badge>,
              description: "Quality and cost based. Weighted technical and financial scores.",
            },
            {
              value: "lcs",
              label: "LCS · Least cost",
              icon: <Calculator className="size-4" />,
              description: "Lowest price among proposals that pass the technical cut-off.",
            },
          ]}
        />
        {method === "qcbs" && (
          <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
            <div className="grid gap-4 md:grid-cols-3">
              <NumberField control={control} name="tech_weight" label="Technical weight" suffix="%" min={0} max={80} step="1" disabled={disabled} />
              <NumberField control={control} name="fin_weight" label="Financial weight" suffix="%" min={0} max={100} step="1" disabled={disabled} />
              <NumberField control={control} name="min_tech_score" label="Minimum technical score" suffix="/ 100" min={0} max={100} disabled={disabled} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Weights must add up to 100. Technical weight is capped at 80 (GFR 192).</span>
                <span className={cn("font-semibold tabular", sum === 100 && (tech ?? 0) <= 80 ? "text-success" : "text-destructive")}>
                  {sum} / 100
                </span>
              </div>
              <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className="bg-primary transition-all" style={{ width: `${Math.min(tech ?? 0, 100)}%` }} />
                <div className="bg-saffron transition-all" style={{ width: `${Math.min(fin ?? 0, Math.max(0, 100 - (tech ?? 0)))}%` }} />
              </div>
              <div className="flex gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-primary" /> Technical {tech ?? 0}%
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-saffron" /> Financial {fin ?? 0}%
                </span>
              </div>
            </div>
          </div>
        )}
        {method === "lcs" && (
          <NumberField
            control={control}
            name="min_tech_score"
            label="Minimum technical score"
            suffix="/ 100"
            min={0}
            max={100}
            disabled={disabled}
            className="md:max-w-xs"
          />
        )}
      </Section>
      <Separator />
      <Section title="Covers" icon={<Layers3 />} description="Bids are uploaded in sealed covers and opened in sequence.">
        <RadioCardsField
          control={control}
          name="covers"
          label="Number of covers"
          columns={3}
          disabled={disabled}
          onValueChange={(n) => onCovers(Number(n))}
          options={[
            { value: 1, label: "Single cover", description: "Everything in one envelope. Goods under ₹25 lakh." },
            { value: 2, label: "Two covers", description: "Technical, then financial. The common case." },
            { value: 3, label: "Three covers", description: "Fee/pre-qualification, technical, financial." },
          ]}
        />
        <div className="space-y-3">
          {fields.map((f, i) => (
            <div key={f._key} className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-[auto_1fr_220px] md:items-start">
              <div className="grid size-9 place-items-center rounded-lg bg-primary/10 text-sm font-semibold text-primary tabular md:mt-6">
                {i + 1}
              </div>
              <TextField control={control} name={`cover_details.${i}.name`} label={`Cover ${i + 1} contents`} disabled={disabled} />
              <TextField
                control={control}
                name={`cover_details.${i}.doc_types`}
                label="Accepted file types"
                placeholder=".pdf,.xlsx"
                disabled={disabled}
              />
            </div>
          ))}
        </div>
      </Section>
      <Separator />
      <Section title="Reverse auction" icon={<Gavel />}>
        <SwitchField
          control={control}
          name="reverse_auction"
          label="Run an e-reverse auction after financial opening"
          description="Qualified bidders compete live on price, starting from L1."
          disabled={disabled}
        />
      </Section>
    </div>
  )
}
