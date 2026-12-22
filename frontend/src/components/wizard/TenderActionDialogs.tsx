// Dialogs for published tenders: issue a corrigendum (only contract-allowed fields) or cancel.
import { useEffect, useMemo } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { FilePenLine, Plus, Trash2 } from "lucide-react"
import { useFieldArray, useForm, useWatch, type Control } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { CheckboxField, DateTimeField, NumberField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields"
import { LoadingGrid } from "@/components/common/States"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, http } from "@/lib/api"
import { formatDateTime, formatINR } from "@/lib/format"
import type { TenderDetail } from "@/lib/types"
import { cn } from "@/lib/utils"

import { CRITERION_TYPES, newId } from "./schema"

const CORRIGENDUM_FIELDS = [
  "bid_submission_end",
  "bid_opening_at",
  "prebid_meeting_at",
  "estimated_value",
  "emd_amount",
  "period_of_work_days",
  "description",
  "eligibility",
] as const
type CorrField = (typeof CORRIGENDUM_FIELDS)[number]

const LABELS: Record<CorrField, string> = {
  bid_submission_end: "Bid submission end",
  bid_opening_at: "Bid opening",
  prebid_meeting_at: "Pre-bid meeting",
  estimated_value: "Estimated value",
  emd_amount: "EMD amount",
  period_of_work_days: "Period of work",
  description: "Scope of work",
  eligibility: "Eligibility criteria",
}

const corrSchema = z
  .object({
    summary: z.string().trim().min(10, "Explain the change in at least 10 characters").max(2000),
    change: z.object(Object.fromEntries(CORRIGENDUM_FIELDS.map((f) => [f, z.boolean()])) as Record<CorrField, z.ZodBoolean>),
    bid_submission_end: z.string().nullable(),
    bid_opening_at: z.string().nullable(),
    prebid_meeting_at: z.string().nullable(),
    estimated_value: z.number().min(0).nullable(),
    emd_amount: z.number().min(0).nullable(),
    period_of_work_days: z.number().int().min(1).nullable(),
    description: z.string().nullable(),
    eligibility: z.array(
      z.object({
        id: z.string(),
        type: z.enum(["financial", "technical", "legal", "other"]),
        description: z.string().trim().min(3, "Describe the criterion"),
        mandatory: z.boolean(),
      }),
    ),
  })
  .superRefine((v, ctx) => {
    if (!CORRIGENDUM_FIELDS.some((f) => v.change[f])) ctx.addIssue({ code: "custom", path: ["summary"], message: "Pick at least one field to change" })
    const end = v.change.bid_submission_end ? v.bid_submission_end : null
    if (v.change.bid_submission_end && !end) ctx.addIssue({ code: "custom", path: ["bid_submission_end"], message: "Choose the new date" })
    if (end && new Date(end) < new Date()) ctx.addIssue({ code: "custom", path: ["bid_submission_end"], message: "Must be in the future" })
    if (v.change.bid_opening_at && v.bid_opening_at && end && new Date(v.bid_opening_at) < new Date(end))
      ctx.addIssue({ code: "custom", path: ["bid_opening_at"], message: "Opening must be on or after submission end" })
  })
type CorrValues = z.infer<typeof corrSchema>

function initial(t?: TenderDetail): CorrValues {
  return {
    summary: "",
    change: Object.fromEntries(CORRIGENDUM_FIELDS.map((f) => [f, false])) as Record<CorrField, boolean>,
    bid_submission_end: t?.bid_submission_end ?? null,
    bid_opening_at: t?.bid_opening_at ?? null,
    prebid_meeting_at: t?.prebid_meeting_at ?? null,
    estimated_value: t?.estimated_value ?? null,
    emd_amount: t?.emd_amount ?? null,
    period_of_work_days: t?.period_of_work_days ?? null,
    description: t?.description ?? "",
    eligibility: t?.eligibility ?? [],
  }
}

function current(t: TenderDetail, f: CorrField): string {
  switch (f) {
    case "bid_submission_end":
    case "bid_opening_at":
    case "prebid_meeting_at":
      return formatDateTime(t[f])
    case "estimated_value":
    case "emd_amount":
      return formatINR(t[f], { compact: false })
    case "period_of_work_days":
      return t.period_of_work_days ? `${t.period_of_work_days} days` : "—"
    case "description":
      return t.description ? `${t.description.slice(0, 80)}${t.description.length > 80 ? "…" : ""}` : "—"
    case "eligibility":
      return `${t.eligibility.length} criteria`
  }
}

export function CorrigendumDialog({
  tenderId,
  open,
  onOpenChange,
}: {
  tenderId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const qc = useQueryClient()
  const { data: tender, isLoading } = useQuery({
    queryKey: ["tender", tenderId],
    queryFn: () => http.get<TenderDetail>(`/tenders/${tenderId}`),
    enabled: Boolean(tenderId) && open,
  })
  const form = useForm<CorrValues>({ resolver: zodResolver(corrSchema), defaultValues: initial() })
  useEffect(() => {
    if (tender && open) form.reset(initial(tender))
  }, [tender, open, form])
  const change = useWatch({ control: form.control, name: "change" })

  const submit = form.handleSubmit(async (v) => {
    if (!tenderId) return
    const changes: Record<string, unknown> = {}
    for (const f of CORRIGENDUM_FIELDS) if (v.change[f]) changes[f] = v[f]
    try {
      const t = await http.post<TenderDetail>(`/tenders/${tenderId}/corrigenda`, { summary: v.summary.trim(), changes })
      qc.setQueryData(["tender", tenderId], t)
      void qc.invalidateQueries({ queryKey: ["tenders"] })
      toast.success("Corrigendum issued", { description: "Bidders and watchers are notified." })
      onOpenChange(false)
    } catch (e) {
      if (e instanceof ApiError) {
        for (const [field, message] of Object.entries(e.fieldErrors())) {
          if ((CORRIGENDUM_FIELDS as readonly string[]).includes(field) || field === "summary")
            form.setError(field as keyof CorrValues, { type: "server", message })
        }
      }
      toast.error(e instanceof ApiError ? e.message : "Couldn't issue the corrigendum")
    }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle className="flex items-center gap-2">
            <FilePenLine className="size-5 text-primary" /> Issue a corrigendum
          </DialogTitle>
          <DialogDescription>
            {tender ? `${tender.reference_no} · ${tender.title}` : "Change a published tender. Every bidder and watcher is notified."}
          </DialogDescription>
        </DialogHeader>
        {isLoading || !tender ? (
          <div className="p-5">
            <LoadingGrid rows={2} />
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-5 p-5">
                <TextareaField control={form.control} name="summary" label="What changes and why" required rows={2} />
                <div className="space-y-2">
                  <p className="text-sm font-medium">Fields to change</p>
                  <div className="divide-y rounded-xl border">
                    {CORRIGENDUM_FIELDS.map((f) => (
                      <div key={f} className={cn("space-y-3 p-3", change?.[f] && "bg-primary/[0.03]")}>
                        <div className="flex items-center justify-between gap-3">
                          <CheckboxField control={form.control} name={`change.${f}`} label={LABELS[f]} />
                          <span className="truncate text-xs text-muted-foreground">Now: {current(tender, f)}</span>
                        </div>
                        {change?.[f] && <NewValue control={form.control} field={f} />}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </ScrollArea>
            <DialogFooter className="border-t p-4">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting && <Spinner />} Issue corrigendum
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function NewValue({ control, field }: { control: Control<CorrValues>; field: CorrField }) {
  switch (field) {
    case "bid_submission_end":
    case "bid_opening_at":
    case "prebid_meeting_at":
      return <DateTimeField control={control} name={field} label={`New ${LABELS[field].toLowerCase()}`} />
    case "estimated_value":
    case "emd_amount":
      return <NumberField control={control} name={field} label={`New ${LABELS[field].toLowerCase()}`} prefix="₹" min={0} />
    case "period_of_work_days":
      return <NumberField control={control} name={field} label="New period of work" suffix="days" min={1} step="1" />
    case "description":
      return <TextareaField control={control} name="description" label="New scope of work" rows={5} />
    case "eligibility":
      return <EligibilityEditor control={control} />
  }
}

function EligibilityEditor({ control }: { control: Control<CorrValues> }) {
  const { fields, append, remove } = useFieldArray({ control, name: "eligibility", keyName: "_key" })
  return (
    <div className="space-y-2">
      {fields.map((f, i) => (
        <div key={f._key} className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[140px_1fr_auto_auto] sm:items-end">
          <SelectField control={control} name={`eligibility.${i}.type`} label="Type" options={CRITERION_TYPES} />
          <TextField control={control} name={`eligibility.${i}.description`} label="Requirement" />
          <SwitchField control={control} name={`eligibility.${i}.mandatory`} label="Mandatory" className="border-0 p-0 sm:pb-2" />
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove criterion ${i + 1}`} onClick={() => remove(i)}>
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => append({ id: newId(), type: "technical", description: "", mandatory: true })}>
        <Plus /> Add criterion
      </Button>
    </div>
  )
}

const cancelSchema = z.object({ reason: z.string().trim().min(10, "Give a reason of at least 10 characters").max(1000) })

export function CancelTenderDialog({
  tender,
  open,
  onOpenChange,
}: {
  tender: { id: string; title: string; reference_no: string } | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const qc = useQueryClient()
  const form = useForm<z.infer<typeof cancelSchema>>({ resolver: zodResolver(cancelSchema), defaultValues: { reason: "" } })
  useEffect(() => {
    if (open) form.reset({ reason: "" })
  }, [open, form])
  const submit = form.handleSubmit(async ({ reason }) => {
    if (!tender) return
    try {
      const t = await http.post<TenderDetail>(`/tenders/${tender.id}/cancel`, { reason: reason.trim() })
      qc.setQueryData(["tender", tender.id], t)
      void qc.invalidateQueries({ queryKey: ["tenders"] })
      toast.success("Tender cancelled", { description: "Bidders are notified." })
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't cancel the tender")
    }
  })
  const title = useMemo(() => (tender ? `${tender.reference_no} · ${tender.title}` : ""), [tender])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Cancel this tender?</DialogTitle>
            <DialogDescription className="line-clamp-2">{title}</DialogDescription>
          </DialogHeader>
          <TextareaField
            control={form.control}
            name="reason"
            label="Reason for cancellation"
            required
            rows={4}
            description="Published on the tender page and sent to every bidder (GFR 173(xvi))."
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Keep tender
            </Button>
            <Button type="submit" variant="destructive" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />} Cancel tender
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
