import { useId } from "react"
import { FileText, Tags } from "lucide-react"
import { useWatch, type UseFormReturn } from "react-hook-form"

import { SelectField, TextareaField, TextField } from "@/components/forms/fields"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"

import { useEnumOptions } from "../options"
import type { TenderFormValues } from "../schema"
import { Section } from "../Section"
import { TagsField } from "../TagsField"

const TAG_SUGGESTIONS = ["civil-works", "it-services", "amc", "supply", "smart-city", "solar", "healthcare", "road"]

export function BasicsStep({ form, disabled }: { form: UseFormReturn<TenderFormValues>; disabled?: boolean }) {
  const { control } = form
  const opts = useEnumOptions()
  const refId = useId()
  // Read-only: the server generates the reference number on the first save, and the form never sends it back.
  const reference = useWatch({ control, name: "reference_no" })
  return (
    <div className="space-y-8">
      <Section title="What is being procured" icon={<FileText />} description="Bidders see the title and summary first.">
        <TextField
          control={control}
          name="title"
          label="Tender title"
          required
          disabled={disabled}
          placeholder="e.g. Construction of 4-lane flyover at Ghodbunder Road junction"
        />
        <div className="grid gap-4 md:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={refId}>Reference number</FieldLabel>
            <Input id={refId} value={reference || "Generated when you first save"} readOnly aria-readonly className="bg-muted/50 text-muted-foreground" />
            <FieldDescription>TenderHub assigns it; bidders quote it in their bids.</FieldDescription>
          </Field>
          <SelectField
            control={control}
            name="procurement_category"
            label="Procurement category"
            required
            disabled={disabled}
            options={opts.procurementCategories}
          />
          <SelectField
            control={control}
            name="tender_type"
            label="Tender type"
            required
            disabled={disabled}
            options={opts.tenderTypes}
            description="Sets the minimum bid period: 21 days for open or limited, 28 for global, 7 for the others."
          />
          <SelectField
            control={control}
            name="form_of_contract"
            label="Form of contract"
            disabled={disabled}
            options={opts.formsOfContract}
          />
        </div>
        <TextareaField
          control={control}
          name="summary"
          label="Summary"
          rows={2}
          disabled={disabled}
          description="One or two lines shown on search results and alerts."
        />
        <TextareaField
          control={control}
          name="description"
          label="Scope of work"
          rows={9}
          disabled={disabled}
          required
          description="Describe deliverables, location of work and key specifications. Markdown is supported."
        />
      </Section>
      <Separator />
      <Section title="Discovery" icon={<Tags />} description="Tags help vendors and saved-search alerts find this tender.">
        <TagsField control={control} name="tags" label="Tags" suggestions={TAG_SUGGESTIONS} disabled={disabled} />
      </Section>
    </div>
  )
}
