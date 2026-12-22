// The buyer's technical evaluation of one bid: qualify or not, score each criterion, remarks.
import { useEffect, useMemo } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { BadgeCheck, CircleX, Sigma } from "lucide-react"
import { useFieldArray, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { NumberField, TextareaField, TextField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { LinkedDocuments } from "@/components/wizard/DocumentList"
import { RadioCardsField } from "@/components/wizard/RadioCardsField"
import { ApiError, http } from "@/lib/api"
import type { BidForEvaluation, TenderDetail } from "@/lib/types"
import { cn } from "@/lib/utils"

const schema = z
  .object({
    qualified: z.enum(["yes", "no"], { error: "Decide whether the bid qualifies" }),
    tech_score: z.number({ error: "Enter a score" }).min(0).max(100, "Out of 100").nullable(),
    criteria_scores: z.array(
      z.object({
        criterion_id: z.string(),
        score: z.number({ error: "Score" }).min(0).max(100, "≤ 100").nullable(),
        remarks: z.string().max(500),
      }),
    ),
    remarks: z.string().trim().max(2000),
    needs_score: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.qualified === "no" && v.remarks.length < 5)
      ctx.addIssue({ code: "custom", path: ["remarks"], message: "Say why the bid is disqualified" })
    if (v.qualified === "yes" && v.needs_score && v.tech_score == null)
      ctx.addIssue({ code: "custom", path: ["tech_score"], message: "This method needs a technical score" })
  })
type Values = z.infer<typeof schema>

export function EvaluationDialog({
  bid,
  tender,
  open,
  onOpenChange,
  onSaved,
}: {
  bid: BidForEvaluation | null
  tender: TenderDetail
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (bid: BidForEvaluation) => void
}) {
  const needsScore = tender.evaluation_method !== "l1"
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { qualified: "yes", tech_score: null, criteria_scores: [], remarks: "", needs_score: needsScore },
  })
  const { fields } = useFieldArray({ control: form.control, name: "criteria_scores", keyName: "_key" })

  useEffect(() => {
    if (!bid || !open) return
    form.reset({
      qualified: bid.evaluation?.qualified === false ? "no" : "yes",
      tech_score: bid.evaluation?.tech_score ?? null,
      criteria_scores: tender.eligibility.map((c) => ({ criterion_id: c.id, score: null, remarks: "" })),
      remarks: bid.evaluation?.remarks ?? "",
      needs_score: needsScore,
    })
  }, [bid, open, tender.eligibility, needsScore, form])

  const [qualified, techScore, scores] = useWatch({ control: form.control, name: ["qualified", "tech_score", "criteria_scores"] })
  const average = useMemo(() => {
    const vals = (scores ?? []).map((s) => s.score).filter((s): s is number => s != null)
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null
  }, [scores])
  const belowCutoff = qualified === "yes" && tender.min_tech_score != null && techScore != null && techScore < tender.min_tech_score

  const compliance = new Map(bid?.technical?.compliance?.map((c) => [c.criterion_id, c]) ?? [])
  const missingMandatory = tender.eligibility.filter((c) => c.mandatory && !compliance.get(c.id)?.complies)

  const submit = form.handleSubmit(async (v) => {
    if (!bid) return
    try {
      const res = await http.post<BidForEvaluation>(`/bids/${bid.id}/evaluate`, {
        qualified: v.qualified === "yes",
        tech_score: v.tech_score,
        criteria_scores: v.criteria_scores
          .filter((c) => c.score != null || c.remarks.trim())
          .map((c) => ({ criterion_id: c.criterion_id, score: c.score ?? 0, remarks: c.remarks.trim() })),
        remarks: v.remarks.trim(),
      })
      onSaved(res)
      toast.success(`${bid.vendor_org_name} ${v.qualified === "yes" ? "qualified" : "disqualified"}`)
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't save the evaluation")
    }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle>Technical evaluation · {bid?.vendor_org_name}</DialogTitle>
          <DialogDescription>
            {bid?.vendor_msme && <Badge variant="outline" className="mr-2">MSE</Badge>}
            {tender.evaluation_method.toUpperCase()}
            {tender.min_tech_score != null && ` · cut-off ${tender.min_tech_score}`}
            {tender.tech_weight != null && ` · technical weight ${tender.tech_weight}%`}
          </DialogDescription>
        </DialogHeader>
        {bid && (
          <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-6 p-5">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Fact label="Experience" value={bid.technical?.experience_years != null ? `${bid.technical.experience_years} yrs` : "—"} need={tender.min_experience_years != null ? `${tender.min_experience_years} yrs` : null} />
                  <Fact label="Turnover" value={bid.technical?.turnover_cr != null ? `₹${bid.technical.turnover_cr} Cr` : "—"} need={tender.min_turnover_cr != null ? `₹${tender.min_turnover_cr} Cr` : null} />
                  <Fact label="Similar works" value={String(bid.technical?.similar_works?.length ?? 0)} need={tender.similar_work_value_cr != null ? `1 × ₹${tender.similar_work_value_cr} Cr` : null} />
                </div>
                {missingMandatory.length > 0 && (
                  <p className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                    The bidder doesn't claim compliance with {missingMandatory.length} mandatory{" "}
                    {missingMandatory.length === 1 ? "criterion" : "criteria"}.
                  </p>
                )}

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Criteria</h3>
                  {fields.length === 0 && <p className="text-sm text-muted-foreground">This tender has no listed criteria.</p>}
                  {fields.map((f, i) => {
                    const crit = tender.eligibility.find((c) => c.id === f.criterion_id)
                    const claim = compliance.get(f.criterion_id)
                    return (
                      <div key={f._key} className="rounded-xl border bg-card p-3">
                        <div className="mb-2 flex flex-wrap items-start gap-2">
                          <p className="min-w-0 flex-1 text-sm font-medium">{crit?.description}</p>
                          {crit?.mandatory && <Badge variant="outline">Mandatory</Badge>}
                          <Badge variant={claim?.complies ? "default" : "destructive"}>
                            {claim?.complies ? "Claims compliance" : "No claim"}
                          </Badge>
                        </div>
                        {claim?.remarks && <p className="mb-2 text-xs text-muted-foreground">Bidder: “{claim.remarks}”</p>}
                        <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
                          <NumberField control={form.control} name={`criteria_scores.${i}.score`} label="Score" suffix="/ 100" min={0} max={100} />
                          <TextField control={form.control} name={`criteria_scores.${i}.remarks`} label="Evaluator note" />
                        </div>
                      </div>
                    )
                  })}
                </div>

                {bid.technical?.approach && (
                  <div className="space-y-1.5">
                    <h3 className="text-sm font-semibold">Approach & methodology</h3>
                    <p className="whitespace-pre-wrap rounded-xl border bg-muted/30 p-3 text-sm">{bid.technical.approach}</p>
                  </div>
                )}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Bid documents</h3>
                  <LinkedDocuments kind="bid_document" entityType="bid" entityId={bid.id} readOnly />
                </div>

                <Separator />
                <RadioCardsField
                  control={form.control}
                  name="qualified"
                  label="Decision"
                  options={[
                    { value: "yes", label: "Technically qualified", icon: <BadgeCheck className="size-4" />, description: "The financial bid will be opened." },
                    { value: "no", label: "Disqualified", icon: <CircleX className="size-4" />, description: "The financial bid stays sealed." },
                  ]}
                />
                <div className="grid gap-4 sm:grid-cols-[220px_1fr] sm:items-start">
                  <div className="space-y-2">
                    <NumberField
                      control={form.control}
                      name="tech_score"
                      label="Technical score"
                      suffix="/ 100"
                      min={0}
                      max={100}
                      required={needsScore}
                      description={belowCutoff ? undefined : needsScore ? "Used in ranking." : "Optional for L1."}
                    />
                    {average != null && (
                      <Button type="button" variant="outline" size="xs" onClick={() => form.setValue("tech_score", average, { shouldValidate: true })}>
                        <Sigma /> Use criteria average ({average})
                      </Button>
                    )}
                    {belowCutoff && (
                      <p className="text-xs text-destructive">Below the cut-off of {tender.min_tech_score}. Consider disqualifying.</p>
                    )}
                  </div>
                  <TextareaField
                    control={form.control}
                    name="remarks"
                    label="Remarks"
                    rows={4}
                    required={qualified === "no"}
                    description="Shared with the bidder with the result."
                  />
                </div>
              </div>
            </ScrollArea>
            <DialogFooter className="border-t p-4">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting} variant={qualified === "no" ? "destructive" : "default"}>
                {form.formState.isSubmitting && <Spinner />} Save evaluation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Fact({ label, value, need }: { label: string; value: string; need: string | null }) {
  return (
    <div className={cn("rounded-xl border bg-card p-3")}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular">{value}</p>
      {need && <p className="text-xs text-muted-foreground">Needs {need}</p>}
    </div>
  )
}
