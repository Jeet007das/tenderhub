import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2, Save } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { CheckboxField, MultiComboboxField, NumberField, SelectField, TextareaField, TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { FieldGroup, FieldSet, FieldLegend } from "@/components/ui/field"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ApiError, http } from "@/lib/api"
import { useDomains, useStates } from "@/lib/queries"
import type { Organization } from "@/lib/types"

import { ORG_TYPES } from "./constants"
import { adminKeys } from "./hooks"

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/
export const UDYAM_RE = /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/

const optional = (re: RegExp, msg: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => v === "" || re.test(v), msg)

const schema = z.object({
  name: z.string().trim().min(2, "Enter the organisation name"),
  type: z.enum(["platform", "buyer", "vendor"]),
  state_code: z.string().nullable(),
  city: z.string().trim(),
  address: z.string().trim(),
  gstin: optional(GSTIN_RE, "GSTIN is 15 characters, e.g. 27AAACT2727Q1ZW"),
  pan: optional(PAN_RE, "PAN is 10 characters, e.g. AAACT2727Q"),
  udyam_number: optional(UDYAM_RE, "Format: UDYAM-XX-00-0000000"),
  domains: z.array(z.string()),
  states_served: z.array(z.string()),
  turnover_cr: z.number().min(0, "Can't be negative").nullable(),
  msme: z.boolean(),
  startup: z.boolean(),
})
type Values = z.input<typeof schema>
type Output = z.output<typeof schema>

const blank: Values = {
  name: "",
  type: "vendor",
  state_code: null,
  city: "",
  address: "",
  gstin: "",
  pan: "",
  udyam_number: "",
  domains: [],
  states_served: [],
  turnover_cr: null,
  msme: false,
  startup: false,
}

function toValues(o: Organization): Values {
  return {
    name: o.name,
    type: o.type,
    state_code: o.state_code,
    city: o.city ?? "",
    address: o.address ?? "",
    gstin: o.gstin ?? "",
    pan: o.pan ?? "",
    udyam_number: o.udyam_number ?? "",
    domains: o.domains,
    states_served: o.states_served,
    turnover_cr: o.turnover_cr,
    msme: o.msme,
    startup: o.startup,
  }
}

/** `org === undefined` → closed; `null` → create; otherwise edit. */
export function OrgSheet({ org, onClose }: { org: Organization | null | undefined; onClose: () => void }) {
  const qc = useQueryClient()
  const states = useStates()
  const domains = useDomains()
  const form = useForm<Values, unknown, Output>({ resolver: zodResolver(schema), values: org ? toValues(org) : blank })
  const type = useWatch({ control: form.control, name: "type" })
  const stateOptions = (states.data ?? []).map((s) => ({ value: s.code, label: s.name, hint: s.code }))
  const save = useMutation({
    mutationFn: (v: Output) => {
      const body = {
        ...v,
        city: v.city || null,
        address: v.address || null,
        gstin: v.gstin || null,
        pan: v.pan || null,
        udyam_number: v.udyam_number || null,
      }
      return org ? http.patch<Organization>(`/admin/organizations/${org.id}`, body) : http.post<Organization>("/admin/organizations", body)
    },
    onSuccess: (o) => {
      toast.success(org ? `Saved ${o.name}` : `Created ${o.name}`)
      void qc.invalidateQueries({ queryKey: adminKeys.orgs })
      onClose()
    },
    onError: (e) => {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors())) form.setError(k as "name", { message: m })
      toast.error(e instanceof ApiError ? e.message : "Couldn't save the organisation")
    },
  })
  return (
    <Sheet open={org !== undefined} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{org ? `Edit ${org.name}` : "New organisation"}</SheetTitle>
          <SheetDescription>
            {org ? `${org.member_count} member(s). Changes are audited.` : "Buyers publish tenders; vendors bid on them."}
          </SheetDescription>
        </SheetHeader>
        <form id="org-form" noValidate className="space-y-6 px-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          <FieldSet>
            <FieldLegend>Identity</FieldLegend>
            <FieldGroup>
              <TextField control={form.control} name="name" label="Name" required />
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField control={form.control} name="type" label="Type" required options={ORG_TYPES} disabled={org?.type === "platform"} />
                <SelectField control={form.control} name="state_code" label="Home state" options={stateOptions} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField control={form.control} name="city" label="City" />
                <TextareaField control={form.control} name="address" label="Address" rows={2} />
              </div>
            </FieldGroup>
          </FieldSet>
          <FieldSet>
            <FieldLegend>Registration</FieldLegend>
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField control={form.control} name="gstin" label="GSTIN" placeholder="27AAACT2727Q1ZW" />
                <TextField control={form.control} name="pan" label="PAN" placeholder="AAACT2727Q" />
                <TextField control={form.control} name="udyam_number" label="Udyam no." placeholder="UDYAM-MH-01-0000001" />
              </div>
            </FieldGroup>
          </FieldSet>
          <FieldSet>
            <FieldLegend>{type === "buyer" ? "Procurement profile" : "Capability profile"}</FieldLegend>
            <FieldGroup>
              <MultiComboboxField
                control={form.control}
                name="domains"
                label="Domains"
                options={(domains.data ?? []).map((d) => ({ value: d.key, label: d.name }))}
                description={type === "buyer" ? "What this department usually procures." : "Where this vendor competes; drives recommendations."}
              />
              <MultiComboboxField control={form.control} name="states_served" label="States served" options={stateOptions} />
              <div className="grid gap-4 sm:grid-cols-3 sm:items-end">
                <NumberField control={form.control} name="turnover_cr" label="Annual turnover" suffix="₹ Cr" min={0} />
                <CheckboxField control={form.control} name="msme" label="MSME registered" />
                <CheckboxField control={form.control} name="startup" label="DPIIT startup" />
              </div>
            </FieldGroup>
          </FieldSet>
        </form>
        <SheetFooter className="flex-row justify-end">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="org-form" disabled={save.isPending}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} {org ? "Save changes" : "Create organisation"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
