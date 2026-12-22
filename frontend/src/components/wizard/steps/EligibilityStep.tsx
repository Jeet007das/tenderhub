import { ArrowDown, ArrowUp, ListChecks, Plus, Scale, Trash2 } from "lucide-react"
import { useFieldArray, type UseFormReturn } from "react-hook-form"

import { CheckboxField, NumberField, SelectField, TextField } from "@/components/forms/fields"
import { EmptyState } from "@/components/common/States"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"

import { CRITERION_TYPES, newId, type CriterionForm, type TenderFormValues } from "../schema"
import { Section } from "../Section"

const COMMON: Omit<CriterionForm, "id">[] = [
  { type: "legal", description: "Valid GST registration and PAN", mandatory: true },
  { type: "legal", description: "Not blacklisted or debarred by any government body (self-declaration)", mandatory: true },
  { type: "financial", description: "Positive net worth in the last audited financial year", mandatory: true },
  { type: "technical", description: "ISO 9001 certified quality management system", mandatory: false },
  { type: "technical", description: "Valid registration in the appropriate class with the state PWD/CPWD", mandatory: false },
]

export function EligibilityStep({ form, disabled }: { form: UseFormReturn<TenderFormValues>; disabled?: boolean }) {
  const { control } = form
  const { fields, append, remove, move } = useFieldArray({ control, name: "eligibility", keyName: "_key" })
  const existing = new Set(fields.map((f) => f.description))

  return (
    <div className="space-y-8">
      <Section title="Qualification thresholds" icon={<Scale />} description="Minimums a bidder must meet to be considered.">
        <div className="grid gap-4 md:grid-cols-3">
          <NumberField
            control={control}
            name="min_turnover_cr"
            label="Average annual turnover"
            suffix="₹ Cr"
            min={0}
            step="0.01"
            disabled={disabled}
            description="Over the last three financial years."
          />
          <NumberField control={control} name="min_experience_years" label="Experience" suffix="years" min={0} step="1" disabled={disabled} />
          <NumberField
            control={control}
            name="similar_work_value_cr"
            label="Similar work value"
            suffix="₹ Cr"
            min={0}
            step="0.01"
            disabled={disabled}
            description="At least one completed similar work."
          />
        </div>
      </Section>
      <Separator />
      <Section
        title="Eligibility criteria"
        icon={<ListChecks />}
        description="Bidders mark compliance against each criterion. Mandatory ones block submission until met."
        actions={
          <Button type="button" size="sm" onClick={() => append({ id: newId(), type: "technical", description: "", mandatory: true })} disabled={disabled}>
            <Plus /> Add criterion
          </Button>
        }
      >
        {fields.length === 0 ? (
          <EmptyState
            icon={<ListChecks />}
            title="No criteria yet"
            description="Add your own or start from the common ones below."
          />
        ) : (
          <ol className="space-y-3">
            {fields.map((f, i) => (
              <li key={f._key} className="group rounded-xl border bg-card p-4 shadow-xs transition-colors hover:border-primary/30">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <Badge variant="outline" className="tabular">
                    Criterion {i + 1}
                  </Badge>
                  <div className="flex gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Move criterion ${i + 1} up`}
                      disabled={disabled || i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Move criterion ${i + 1} down`}
                      disabled={disabled || i === fields.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove criterion ${i + 1}`}
                      disabled={disabled}
                      onClick={() => remove(i)}
                      className="hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-[180px_1fr_auto] md:items-start">
                  <SelectField control={control} name={`eligibility.${i}.type`} label="Type" options={CRITERION_TYPES} disabled={disabled} />
                  <TextField control={control} name={`eligibility.${i}.description`} label="Requirement" disabled={disabled} />
                  <CheckboxField control={control} name={`eligibility.${i}.mandatory`} label="Mandatory" disabled={disabled} className="md:pt-7" />
                </div>
              </li>
            ))}
          </ol>
        )}
        {!disabled && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Common criteria</p>
            <div className="flex flex-wrap gap-2">
              {COMMON.filter((c) => !existing.has(c.description)).map((c) => (
                <button
                  key={c.description}
                  type="button"
                  onClick={() => append({ ...c, id: newId() })}
                  className="rounded-full border border-dashed px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary"
                >
                  + {c.description}
                </button>
              ))}
            </div>
          </div>
        )}
      </Section>
    </div>
  )
}
