// Read-only summary of a tender form, grouped by wizard step. Used by the review step and by the
// read-only view of published tenders.
import type { ReactNode } from "react"
import { Pencil } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDateTime, formatINR, titleCase } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import { cn } from "@/lib/utils"

import { useEnumOptions } from "./options"
import { boqTotals, computeEmd, type StepKey, type TenderFormValues } from "./schema"

function Def({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const empty = children === null || children === undefined || children === "" || children === "—"
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("truncate text-sm font-medium", empty && "font-normal text-muted-foreground/70")}>{empty ? "Not set" : children}</dd>
    </div>
  )
}

function Block({
  title,
  step,
  onEdit,
  issues = 0,
  children,
  className,
}: {
  title: string
  step: StepKey
  onEdit?: (step: StepKey) => void
  issues?: number
  children: ReactNode
  className?: string
}) {
  return (
    <Card size="sm" className={cn(issues > 0 && "ring-destructive/30", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {title}
          {issues > 0 && (
            <Badge variant="destructive" className="tabular">
              {issues} to fix
            </Badge>
          )}
        </CardTitle>
        {onEdit && (
          <CardAction>
            <Button type="button" variant="ghost" size="xs" onClick={() => onEdit(step)} aria-label={`Edit ${title}`}>
              <Pencil /> Edit
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function TenderSummary({
  values,
  onEdit,
  issueCounts = {},
  documentsCount,
}: {
  values: TenderFormValues
  onEdit?: (step: StepKey) => void
  issueCounts?: Partial<Record<StepKey, number>>
  documentsCount?: number
}) {
  const { stateName, domainName } = useLabels()
  const opts = useEnumOptions()
  const label = (list: { value: string; label: string }[], v?: string | null) => list.find((o) => o.value === v)?.label ?? titleCase(v)
  const totals = boqTotals(values.boq)
  const emd = computeEmd(values)
  const methods = { l1: "L1 · lowest price", qcbs: "QCBS", lcs: "LCS · least cost" }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Block title="Basics" step="basics" onEdit={onEdit} issues={issueCounts.basics} className="lg:col-span-2">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Def label="Title" className="sm:col-span-2 lg:col-span-4">
            {values.title}
          </Def>
          <Def label="Reference">{values.reference_no}</Def>
          <Def label="Category">{label(opts.procurementCategories, values.procurement_category)}</Def>
          <Def label="Tender type">{label(opts.tenderTypes, values.tender_type)}</Def>
          <Def label="Form of contract">{label(opts.formsOfContract, values.form_of_contract)}</Def>
        </dl>
        {values.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {values.tags.map((t) => (
              <Badge key={t} variant="secondary">
                {t}
              </Badge>
            ))}
          </div>
        )}
      </Block>
      <Block title="Location & authority" step="location" onEdit={onEdit} issues={issueCounts.location}>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Def label="State">{values.state_code ? stateName(values.state_code) : null}</Def>
          <Def label="District">{values.district}</Def>
          <Def label="Domain">{values.domain_key ? domainName(values.domain_key) : null}</Def>
          <Def label="Category">{values.category}</Def>
          <Def label="Department">{values.department}</Def>
          <Def label="Inviting authority">{values.inviting_authority_name}</Def>
        </dl>
      </Block>
      <Block title="Critical dates" step="dates" onEdit={onEdit} issues={issueCounts.dates}>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Def label="Submission closes">{values.bid_submission_end ? formatDateTime(values.bid_submission_end) : null}</Def>
          <Def label="Bid opening">{values.bid_opening_at ? formatDateTime(values.bid_opening_at) : null}</Def>
          <Def label="Pre-bid meeting">{values.prebid_meeting_at ? formatDateTime(values.prebid_meeting_at) : null}</Def>
          <Def label="Clarifications close">{values.clarification_end ? formatDateTime(values.clarification_end) : null}</Def>
        </dl>
      </Block>
      <Block title="Fees & EMD" step="fees" onEdit={onEdit} issues={issueCounts.fees}>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Def label="Estimated value">{values.estimated_value != null ? formatINR(values.estimated_value) : null}</Def>
          <Def label="Tender fee">{values.tender_fee != null ? formatINR(values.tender_fee, { compact: false }) : null}</Def>
          <Def label="EMD">
            {emd != null ? formatINR(emd, { compact: false }) : values.bid_securing_declaration ? "Declaration" : null}
          </Def>
          <Def label="Performance security">{values.performance_security_pct != null ? `${values.performance_security_pct}%` : null}</Def>
          <Def label="Bid validity">{values.bid_validity_days ? `${values.bid_validity_days} days` : null}</Def>
          <Def label="Period of work">{values.period_of_work_days ? `${values.period_of_work_days} days` : null}</Def>
        </dl>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {values.mse_preference && <Badge variant="outline">MSE preference</Badge>}
          {values.startup_relaxation && <Badge variant="outline">Startup relaxation</Badge>}
          {values.emd_exempt_allowed && <Badge variant="outline">EMD exemption</Badge>}
          {values.mii_class_required !== "none" && <Badge variant="outline">{label(opts.miiClasses, values.mii_class_required)}</Badge>}
        </div>
      </Block>
      <Block title="Eligibility" step="eligibility" onEdit={onEdit} issues={issueCounts.eligibility}>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Def label="Min. turnover">{values.min_turnover_cr != null ? `₹${values.min_turnover_cr} Cr` : null}</Def>
          <Def label="Experience">{values.min_experience_years != null ? `${values.min_experience_years} years` : null}</Def>
          <Def label="Similar work">{values.similar_work_value_cr != null ? `₹${values.similar_work_value_cr} Cr` : null}</Def>
        </dl>
        {values.eligibility.length > 0 && (
          <ul className="mt-3 space-y-1.5 text-sm">
            {values.eligibility.slice(0, 5).map((c) => (
              <li key={c.id} className="flex items-start gap-2">
                <Badge variant={c.mandatory ? "default" : "outline"} className="mt-0.5 shrink-0">
                  {c.mandatory ? "Must" : "Nice"}
                </Badge>
                <span className="min-w-0">{c.description || <em className="text-muted-foreground">No description</em>}</span>
              </li>
            ))}
            {values.eligibility.length > 5 && <li className="text-xs text-muted-foreground">+{values.eligibility.length - 5} more</li>}
          </ul>
        )}
      </Block>
      <Block title="Bill of quantities" step="boq" onEdit={onEdit} issues={issueCounts.boq}>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Def label="Lines">{values.boq.length || null}</Def>
          <Def label="Subtotal">{values.boq.length ? formatINR(totals.subtotal) : null}</Def>
          <Def label="With GST">{values.boq.length ? formatINR(totals.total) : null}</Def>
        </dl>
      </Block>
      <Block title="Evaluation & covers" step="evaluation" onEdit={onEdit} issues={issueCounts.evaluation}>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Def label="Method">{methods[values.evaluation_method]}</Def>
          <Def label="Covers">{values.covers}</Def>
          <Def label="Reverse auction">{values.reverse_auction ? "Yes" : "No"}</Def>
          {values.evaluation_method === "qcbs" && (
            <Def label="Weights" className="sm:col-span-3">
              Technical {values.tech_weight ?? 0}% · Financial {values.fin_weight ?? 0}%
              {values.min_tech_score != null && ` · cut-off ${values.min_tech_score}`}
            </Def>
          )}
        </dl>
      </Block>
      {documentsCount !== undefined && (
        <Block title="Documents" step="documents" onEdit={onEdit}>
          <dl>
            <Def label="Files attached">{documentsCount || null}</Def>
          </dl>
        </Block>
      )}
    </div>
  )
}
