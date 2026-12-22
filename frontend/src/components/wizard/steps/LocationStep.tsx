import { Building2, Layers, MapPin } from "lucide-react"
import { useWatch, type UseFormReturn } from "react-hook-form"

import { ComboboxField, TextareaField, TextField } from "@/components/forms/fields"
import { Separator } from "@/components/ui/separator"

import { useDomainOptions, useStateOptions } from "../options"
import type { TenderFormValues } from "../schema"
import { Section } from "../Section"

export function LocationStep({ form, disabled }: { form: UseFormReturn<TenderFormValues>; disabled?: boolean }) {
  const { control } = form
  const [stateCode, domainKey] = useWatch({ control, name: ["state_code", "domain_key"] })
  const { stateOptions, districtOptions, loading: statesLoading } = useStateOptions(stateCode)
  const { domainOptions, categoryOptions, loading: domainsLoading } = useDomainOptions(domainKey)
  return (
    <div className="space-y-8">
      <Section title="Location of work" icon={<MapPin />} description="Drives the statewise views and vendor alerts.">
        <div className="grid gap-4 md:grid-cols-2">
          <ComboboxField
            control={control}
            name="state_code"
            label="State / UT"
            required
            disabled={disabled}
            options={stateOptions}
            placeholder={statesLoading ? "Loading states…" : "Choose a state"}
            searchPlaceholder="Search 36 states and UTs…"
          />
          <ComboboxField
            control={control}
            name="district"
            label="District"
            disabled={disabled || !stateCode}
            options={districtOptions}
            placeholder={stateCode ? "Choose a district" : "Choose a state first"}
            searchPlaceholder="Search districts…"
          />
          <TextField control={control} name="city" label="City / town" disabled={disabled} />
          <TextField control={control} name="pincode" label="PIN code" inputMode="numeric" disabled={disabled} placeholder="400601" />
        </div>
      </Section>
      <Separator />
      <Section title="Classification" icon={<Layers />}>
        <div className="grid gap-4 md:grid-cols-2">
          <ComboboxField
            control={control}
            name="domain_key"
            label="Domain"
            required
            disabled={disabled}
            options={domainOptions}
            placeholder={domainsLoading ? "Loading domains…" : "Choose a domain"}
          />
          <ComboboxField
            control={control}
            name="category"
            label="Category"
            disabled={disabled || !domainKey}
            options={categoryOptions}
            placeholder={domainKey ? "Choose a category" : "Choose a domain first"}
          />
          <TextField control={control} name="department" label="Department" disabled={disabled} className="md:col-span-2" />
        </div>
      </Section>
      <Separator />
      <Section title="Inviting authority" icon={<Building2 />} description="Shown on the notice inviting tender (NIT).">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField control={control} name="inviting_authority_name" label="Authority name" disabled={disabled} placeholder="Executive Engineer, PWD Division" />
          <TextField control={control} name="contact_name" label="Contact person" disabled={disabled} />
          <TextareaField
            control={control}
            name="inviting_authority_address"
            label="Authority address"
            rows={2}
            disabled={disabled}
            className="md:col-span-2"
          />
          <TextField control={control} name="contact_email" label="Contact email" type="email" disabled={disabled} />
          <TextField control={control} name="contact_phone" label="Contact phone" type="tel" disabled={disabled} />
        </div>
      </Section>
    </div>
  )
}
