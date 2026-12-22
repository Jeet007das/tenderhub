import { isPast } from "date-fns"
import { Building2, CalendarClock, FileSignature, Mail, MapPin, Phone, Trophy, User, Wallet } from "lucide-react"
import type { ReactNode } from "react"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDateTime, formatINR, formatNumber, formatPct, fromNow, titleCase } from "@/lib/format"
import type { TenderDetail } from "@/lib/types"
import { cn } from "@/lib/utils"

import { useEnumLabel } from "../labels"
import { Facts, YesNo } from "./Facts"

const EVAL: Record<TenderDetail["evaluation_method"], string> = {
  l1: "Lowest price (L1)",
  qcbs: "Quality and cost (QCBS)",
  lcs: "Least cost selection (LCS)",
}

function Section({ icon, title, description, children }: { icon: ReactNode; title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <span className="grid size-7 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4">{icon}</span>
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function CriticalDates({ tender }: { tender: TenderDetail }) {
  const events = [
    { label: "Published", at: tender.published_at },
    { label: "Document download opens", at: tender.doc_download_start },
    { label: "Pre-bid meeting", at: tender.prebid_meeting_at, note: tender.prebid_meeting_place },
    { label: "Clarifications close", at: tender.clarification_end },
    { label: "Bid submission opens", at: tender.bid_submission_start },
    { label: "Bid submission closes", at: tender.bid_submission_end, key: true },
    { label: "Document download closes", at: tender.doc_download_end },
    { label: "Bid opening", at: tender.bid_opening_at, note: tender.bid_opening_place },
  ]
    .filter((e): e is typeof e & { at: string } => Boolean(e.at))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
  const nextIdx = events.findIndex((e) => !isPast(new Date(e.at)))

  if (!events.length) return <p className="text-sm text-muted-foreground">No dates published yet.</p>
  return (
    <ol className="relative space-y-4 border-l-2 border-dashed border-border pl-5" aria-label="Critical dates">
      {events.map((e, i) => {
        const past = nextIdx === -1 || i < nextIdx
        const next = i === nextIdx
        return (
          <li key={e.label} className="relative">
            <span
              aria-hidden
              className={cn(
                "absolute top-1 -left-[27px] size-3 rounded-full border-2 border-background ring-2",
                past ? "bg-muted-foreground/40 ring-border" : next ? "bg-primary ring-primary/30" : "bg-card ring-primary/30",
              )}
            />
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className={cn("text-sm font-medium", past && "text-muted-foreground", e.key && "font-semibold")}>
                {e.label}
                {next && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary uppercase">Next</span>}
              </p>
              <p className="text-xs text-muted-foreground tabular">
                {formatDateTime(e.at)} · {fromNow(e.at)}
              </p>
            </div>
            {e.note && <p className="text-xs text-muted-foreground">{e.note}</p>}
          </li>
        )
      })}
    </ol>
  )
}

export function OverviewTab({ tender }: { tender: TenderDetail }) {
  const enumLabel = useEnumLabel()
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        {tender.award && (
          <Card className="border-success/30 bg-gradient-to-br from-success/10 to-transparent">
            <CardContent className="flex flex-wrap items-center gap-4">
              <div className="grid size-11 place-items-center rounded-xl bg-success/15 text-success">
                <Trophy className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold tracking-wider text-success uppercase">Awarded</p>
                <p className="font-heading text-lg font-semibold">{tender.award.vendor_org_name}</p>
                {tender.award.remarks && <p className="text-sm text-muted-foreground">{tender.award.remarks}</p>}
              </div>
              <div className="text-right">
                <p className="font-heading text-xl font-bold tabular">{formatINR(tender.award.amount)}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(tender.award.awarded_at)}</p>
              </div>
            </CardContent>
          </Card>
        )}
        <Section icon={<FileSignature />} title="Scope of work">
          {tender.description ? (
            <p className="text-sm leading-relaxed whitespace-pre-line">{tender.description}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{tender.summary ?? "No description provided."}</p>
          )}
          {tender.tags.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {tender.tags.map((t) => (
                <span key={t} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">
                  #{t}
                </span>
              ))}
            </div>
          )}
        </Section>
        <Section icon={<Wallet />} title="Fees and security" description="What you pay, and what you can be exempted from.">
          <Facts
            items={[
              ["Estimated value", formatINR(tender.estimated_value)],
              ["Tender fee", <span key="fee">{formatINR(tender.tender_fee)} {tender.tender_fee_exempt_allowed && <span className="text-xs text-success">(exemption allowed)</span>}</span>],
              [
                "EMD",
                tender.emd_type === "percentage"
                  ? `${formatPct(tender.emd_percentage)} of quote (${formatINR(tender.emd_amount)})`
                  : formatINR(tender.emd_amount),
              ],
              ["EMD exemption (MSE / startup)", <YesNo key="emd" value={tender.emd_exempt_allowed} yes="Allowed" no="Not allowed" />],
              ["Bid securing declaration", <YesNo key="bsd" value={tender.bid_securing_declaration} yes="Accepted" no="Not accepted" />],
              ["Performance security", tender.performance_security_pct !== null ? formatPct(tender.performance_security_pct) : "—"],
            ]}
          />
        </Section>
        <Section icon={<CalendarClock />} title="Contract terms">
          <Facts
            items={[
              ["Tender type", enumLabel("tender_types", tender.tender_type)],
              ["Procurement category", enumLabel("procurement_categories", tender.procurement_category)],
              ["Form of contract", enumLabel("forms_of_contract", tender.form_of_contract)],
              [
                "Evaluation",
                <span key="eval">
                  {EVAL[tender.evaluation_method] ?? titleCase(tender.evaluation_method)}
                  {tender.evaluation_method === "qcbs" && tender.tech_weight !== null && (
                    <span className="text-muted-foreground"> · {tender.tech_weight}:{tender.fin_weight} tech:fin</span>
                  )}
                </span>,
              ],
              ["Minimum technical score", tender.min_tech_score !== null ? formatNumber(tender.min_tech_score) : "—"],
              ["Reverse auction", <YesNo key="ra" value={tender.reverse_auction} />],
              ["Bid validity", tender.bid_validity_days ? `${tender.bid_validity_days} days` : "—"],
              ["Period of work", tender.period_of_work_days ? `${tender.period_of_work_days} days` : "—"],
              ["MSE purchase preference", <YesNo key="mse" value={tender.mse_preference} />],
              ["Make in India class", tender.mii_class_required === "none" ? "Not required" : enumLabel("mii_classes", tender.mii_class_required)],
              ["Startup relaxation", <YesNo key="su" value={tender.startup_relaxation} />],
              ["Covers", `${tender.covers}-cover`],
            ]}
          />
          {tender.cover_details.length > 0 && (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {tender.cover_details.map((c) => (
                <div key={c.no} className="rounded-lg border bg-muted/30 p-3">
                  <p className="text-xs font-semibold text-primary">Cover {c.no}</p>
                  <p className="text-sm font-medium">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{c.doc_types}</p>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
      <div className="space-y-4">
        <Section icon={<CalendarClock />} title="Critical dates">
          <CriticalDates tender={tender} />
        </Section>
        <Section icon={<Building2 />} title="Buyer and contact">
          <div className="space-y-3 text-sm">
            <div>
              <p className="font-semibold">{tender.buyer_org_name}</p>
              {tender.department && <p className="text-muted-foreground">{tender.department}</p>}
            </div>
            {tender.inviting_authority_name && (
              <p className="flex gap-2">
                <User className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>
                  {tender.inviting_authority_name}
                  {tender.inviting_authority_address && (
                    <span className="block text-xs text-muted-foreground">{tender.inviting_authority_address}</span>
                  )}
                </span>
              </p>
            )}
            <p className="flex gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>{[tender.city, tender.district, tender.state_name, tender.pincode].filter(Boolean).join(", ")}</span>
            </p>
            {tender.contact_name && (
              <p className="flex gap-2">
                <User className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                {tender.contact_name}
              </p>
            )}
            {tender.contact_email && (
              <a href={`mailto:${tender.contact_email}`} className="flex gap-2 text-primary hover:underline">
                <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
                {tender.contact_email}
              </a>
            )}
            {tender.contact_phone && (
              <a href={`tel:${tender.contact_phone}`} className="flex gap-2 text-primary hover:underline">
                <Phone className="mt-0.5 size-4 shrink-0" aria-hidden />
                {tender.contact_phone}
              </a>
            )}
          </div>
        </Section>
      </div>
    </div>
  )
}
