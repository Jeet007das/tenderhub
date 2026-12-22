import { BriefcaseBusiness, CheckCircle2, ClipboardCheck, FileText, Plus, Trash2, XCircle } from "lucide-react"
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form"

import { NumberField, SwitchField, TextareaField, TextField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Section } from "@/components/wizard/Section"
import type { TenderDetail } from "@/lib/types"
import { cn } from "@/lib/utils"

import type { BidFormValues } from "./bidSchema"

function Threshold({ label, need, have, unit }: { label: string; need: number | null; have: number | null | undefined; unit: string }) {
  if (need == null) return null
  const ok = have != null && have >= need
  return (
    <div className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", ok ? "border-success/25 bg-success/5" : "bg-muted/30")}>
      {ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-muted-foreground" />}
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-medium tabular">
        needs {need} {unit}
      </span>
      {have != null && <span className="text-muted-foreground tabular">· you have {have}</span>}
    </div>
  )
}

export function TechnicalSection({ form, tender }: { form: UseFormReturn<BidFormValues>; tender: TenderDetail }) {
  const { control } = form
  const works = useFieldArray({ control, name: "technical.similar_works" })
  const [compliance, experience, turnover] = useWatch({
    control,
    name: ["technical.compliance", "technical.experience_years", "technical.turnover_cr"],
  })
  const byId = new Map(tender.eligibility.map((c) => [c.id, c]))
  const met = compliance.filter((c) => c.complies).length

  return (
    <div className="space-y-8">
      <Section
        title="Eligibility compliance"
        icon={<ClipboardCheck />}
        description="Confirm each criterion and say how you meet it. Mandatory criteria must be met to submit."
        actions={
          tender.eligibility.length > 0 && (
            <Badge variant={met === compliance.length ? "default" : "secondary"} className="tabular">
              {met} / {compliance.length} met
            </Badge>
          )
        }
      >
        {compliance.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            This tender lists no specific criteria.
          </p>
        ) : (
          <ol className="space-y-3">
            {compliance.map((c, i) => {
              const crit = byId.get(c.criterion_id)
              return (
                <li
                  key={c.criterion_id}
                  className={cn("rounded-xl border bg-card p-4 transition-colors", c.complies && "border-success/30 bg-success/[0.03]")}
                >
                  <div className="mb-3 flex flex-wrap items-start gap-2">
                    <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold tabular">
                      {i + 1}
                    </span>
                    <p className="min-w-0 flex-1 text-sm font-medium">{crit?.description ?? "Criterion removed by the buyer"}</p>
                    {crit && (
                      <div className="flex gap-1.5">
                        <Badge variant="outline">{crit.type}</Badge>
                        {crit.mandatory && <Badge variant="destructive">Mandatory</Badge>}
                      </div>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-[220px_1fr] md:items-start">
                    <SwitchField control={control} name={`technical.compliance.${i}.complies`} label="We comply" />
                    <TextField
                      control={control}
                      name={`technical.compliance.${i}.remarks`}
                      label="How you meet it"
                      placeholder="Certificate number, page reference in your documents…"
                    />
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </Section>
      <Separator />
      <Section title="Capability" icon={<BriefcaseBusiness />}>
        <div className="grid gap-4 md:grid-cols-2">
          <NumberField control={control} name="technical.experience_years" label="Years of relevant experience" suffix="years" min={0} step="1" />
          <NumberField control={control} name="technical.turnover_cr" label="Average annual turnover" suffix="₹ Cr" min={0} step="0.01" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Threshold label="Experience" need={tender.min_experience_years} have={experience} unit="years" />
          <Threshold label="Turnover" need={tender.min_turnover_cr} have={turnover} unit="₹ Cr" />
        </div>
      </Section>
      <Separator />
      <Section
        title="Similar works completed"
        icon={<FileText />}
        description={tender.similar_work_value_cr ? `The buyer asks for at least one similar work worth ₹${tender.similar_work_value_cr} Cr.` : undefined}
        actions={
          <Button type="button" size="sm" variant="outline" onClick={() => works.append({ title: "", client: "", value_cr: null, year: new Date().getFullYear() - 1 })}>
            <Plus /> Add work
          </Button>
        }
      >
        {works.fields.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No works added yet.</p>
        ) : (
          <div className="space-y-3">
            {works.fields.map((f, i) => (
              <div key={f.id} className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_1fr_140px_110px_auto] md:items-start">
                <TextField control={control} name={`technical.similar_works.${i}.title`} label="Work" />
                <TextField control={control} name={`technical.similar_works.${i}.client`} label="Client" />
                <NumberField control={control} name={`technical.similar_works.${i}.value_cr`} label="Value" suffix="Cr" min={0} step="0.01" />
                <NumberField control={control} name={`technical.similar_works.${i}.year`} label="Year" min={1950} step="1" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove work ${i + 1}`}
                  onClick={() => works.remove(i)}
                  className="hover:bg-destructive/10 hover:text-destructive md:mt-7"
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        )}
      </Section>
      <Separator />
      <TextareaField
        control={control}
        name="technical.approach"
        label="Approach & methodology"
        rows={6}
        description="How you'll execute the work: team, schedule, quality and safety plan."
      />
    </div>
  )
}
