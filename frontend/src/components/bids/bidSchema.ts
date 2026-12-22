// Bid form model: zod schema, mapping to and from BidDetail, live totals and submit readiness.
import { z } from "zod"

import type { BidDetail, BoqItem, TenderDetail } from "@/lib/types"

export const EMD_MODES = ["bg", "dd", "online", "exempt", "declaration"] as const
export type EmdMode = (typeof EMD_MODES)[number]

const optText = (max: number) => z.string().max(max, `Keep this under ${max} characters`).nullable()

export const bidSchema = z.object({
  technical: z.object({
    compliance: z.array(
      z.object({
        criterion_id: z.string(),
        complies: z.boolean(),
        remarks: z.string().max(1000, "Keep remarks under 1000 characters"),
      }),
    ),
    experience_years: z.number({ error: "Enter a number" }).int("Whole years").min(0).max(100).nullable(),
    turnover_cr: z.number({ error: "Enter a number" }).min(0, "Must be 0 or more").nullable(),
    similar_works: z.array(
      z.object({
        title: z.string().trim().min(3, "Name the work"),
        client: z.string().trim().min(2, "Name the client"),
        value_cr: z.number({ error: "Enter the value" }).positive("Must be above 0").nullable(),
        year: z.number({ error: "Enter the year" }).int().min(1950, "Too early").max(2100, "Too late").nullable(),
      }),
    ),
    approach: optText(10000),
  }),
  financial: z.object({
    rates: z.array(z.object({ line_no: z.number(), rate: z.number({ error: "Enter a rate" }).min(0, "Rate ≥ 0").nullable() })),
    lump_sum: z.number({ error: "Enter an amount" }).min(0).nullable(),
    lump_gst_pct: z.number().min(0).max(28).nullable(),
  }),
  emd: z.object({
    mode: z.enum(EMD_MODES).nullable(),
    reference: optText(100),
    bank: optText(120),
    amount: z.number({ error: "Enter the amount" }).min(0).nullable(),
    exemption_reason: optText(500),
  }),
  declarations: z.object({
    mii_class: z.string().nullable(),
    local_content_pct: z.number({ error: "Enter a percentage" }).min(0).max(100, "At most 100").nullable(),
    udyam_number: z
      .string()
      .regex(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/i, "Format: UDYAM-XX-00-0000000")
      .or(z.literal(""))
      .nullable(),
    no_blacklisting: z.boolean(),
    accept_terms: z.boolean(),
  }),
})

export type BidFormValues = z.infer<typeof bidSchema>

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Priced lines, subtotal, GST and total for a set of rates against the tender's BOQ. */
export function bidTotals(
  boq: Pick<BoqItem, "line_no" | "quantity" | "gst_pct">[],
  financial: Pick<BidFormValues["financial"], "rates" | "lump_sum" | "lump_gst_pct">,
) {
  if (!boq.length) {
    const quoted = financial.lump_sum ?? 0
    const gst = round2((quoted * (financial.lump_gst_pct ?? 0)) / 100)
    return { items: [], quoted: round2(quoted), gst, total: round2(quoted + gst), priced: financial.lump_sum != null ? 1 : 0 }
  }
  const rateOf = new Map(financial.rates.map((r) => [r.line_no, r.rate]))
  let quoted = 0
  let gst = 0
  let priced = 0
  const items = boq.map((line) => {
    const rate = rateOf.get(line.line_no) ?? null
    if (rate != null) priced += 1
    const amount = round2((rate ?? 0) * line.quantity)
    quoted += amount
    gst += (amount * (line.gst_pct ?? 0)) / 100
    return { line_no: line.line_no, rate: rate ?? 0, amount }
  })
  return { items, quoted: round2(quoted), gst: round2(gst), total: round2(quoted + gst), priced }
}

/** Estimated BOQ total (with GST) to compare a quote against. Falls back to the estimated value. */
export function estimateOf(tender: Pick<TenderDetail, "boq" | "estimated_value">): number | null {
  if (tender.boq?.length) {
    let total = 0
    for (const l of tender.boq) {
      const amt = l.quantity * l.estimated_rate
      total += amt + (amt * (l.gst_pct ?? 0)) / 100
    }
    return round2(total)
  }
  return tender.estimated_value ?? null
}

export function emptyBid(tender?: Pick<TenderDetail, "eligibility" | "boq" | "emd_amount">): BidFormValues {
  return {
    technical: {
      compliance: (tender?.eligibility ?? []).map((c) => ({ criterion_id: c.id, complies: false, remarks: "" })),
      experience_years: null,
      turnover_cr: null,
      similar_works: [],
      approach: "",
    },
    financial: {
      rates: (tender?.boq ?? []).map((l) => ({ line_no: l.line_no, rate: null })),
      lump_sum: null,
      lump_gst_pct: 18,
    },
    emd: { mode: null, reference: "", bank: "", amount: tender?.emd_amount ?? null, exemption_reason: "" },
    declarations: { mii_class: "none", local_content_pct: null, udyam_number: "", no_blacklisting: false, accept_terms: false },
  }
}

/** BidDetail → form values, aligned to the tender's current criteria and BOQ lines. */
export function fromBid(bid: BidDetail, tender?: Pick<TenderDetail, "eligibility" | "boq" | "emd_amount">): BidFormValues {
  const base = emptyBid(tender)
  const comp = new Map(bid.technical?.compliance?.map((c) => [c.criterion_id, c]) ?? [])
  const rates = new Map(bid.financial?.items?.map((i) => [i.line_no, i.rate]) ?? [])
  const lump = !tender?.boq?.length && bid.financial?.quoted_amount != null
  return {
    technical: {
      compliance: base.technical.compliance.map((c) => ({
        ...c,
        complies: comp.get(c.criterion_id)?.complies ?? false,
        remarks: comp.get(c.criterion_id)?.remarks ?? "",
      })),
      experience_years: bid.technical?.experience_years ?? null,
      turnover_cr: bid.technical?.turnover_cr ?? null,
      similar_works: (bid.technical?.similar_works ?? []).map((w) => ({ ...w })),
      approach: bid.technical?.approach ?? "",
    },
    financial: {
      rates: base.financial.rates.map((r) => ({ ...r, rate: rates.get(r.line_no) ?? null })),
      lump_sum: lump ? (bid.financial?.quoted_amount ?? null) : null,
      lump_gst_pct:
        lump && bid.financial?.quoted_amount && bid.financial.gst_amount != null
          ? round2((bid.financial.gst_amount / bid.financial.quoted_amount) * 100)
          : 18,
    },
    emd: {
      mode: bid.emd?.mode ?? null,
      reference: bid.emd?.reference ?? "",
      bank: bid.emd?.bank ?? "",
      amount: bid.emd?.amount ?? tender?.emd_amount ?? null,
      exemption_reason: bid.emd?.exemption_reason ?? "",
    },
    declarations: {
      mii_class: bid.declarations?.mii_class ?? "none",
      local_content_pct: bid.declarations?.local_content_pct ?? null,
      udyam_number: bid.declarations?.udyam_number ?? "",
      no_blacklisting: bid.declarations?.no_blacklisting ?? false,
      accept_terms: bid.declarations?.accept_terms ?? false,
    },
  }
}

const blank = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null)

/** Form values → PATCH /bids/{id} body. */
export function toBidPayload(v: BidFormValues, tender?: Pick<TenderDetail, "boq">) {
  const totals = bidTotals(tender?.boq ?? [], v.financial)
  const hasRates = tender?.boq?.length ? totals.priced > 0 : v.financial.lump_sum != null
  return {
    technical: {
      compliance: v.technical.compliance.map((c) => ({ ...c, remarks: c.remarks.trim() })),
      experience_years: v.technical.experience_years,
      turnover_cr: v.technical.turnover_cr,
      similar_works: v.technical.similar_works.map((w) => ({
        title: w.title.trim(),
        client: w.client.trim(),
        value_cr: w.value_cr ?? 0,
        year: w.year ?? 0,
      })),
      approach: blank(v.technical.approach),
    },
    financial: {
      items: totals.items,
      quoted_amount: hasRates ? totals.quoted : null,
      gst_amount: hasRates ? totals.gst : null,
      total_amount: hasRates ? totals.total : null,
    },
    emd: {
      mode: v.emd.mode,
      reference: v.emd.mode === "exempt" || v.emd.mode === "declaration" ? null : blank(v.emd.reference),
      bank: v.emd.mode === "bg" || v.emd.mode === "dd" ? blank(v.emd.bank) : null,
      amount: v.emd.mode === "exempt" || v.emd.mode === "declaration" ? null : v.emd.amount,
      exemption_reason: v.emd.mode === "exempt" ? blank(v.emd.exemption_reason) : null,
    },
    declarations: {
      mii_class: v.declarations.mii_class,
      local_content_pct: v.declarations.local_content_pct,
      udyam_number: blank(v.declarations.udyam_number),
      no_blacklisting: v.declarations.no_blacklisting,
      accept_terms: v.declarations.accept_terms,
    },
  }
}

export type BidSectionKey = "technical" | "financial" | "emd" | "declarations" | "documents" | "review"

export interface BidIssue {
  section: BidSectionKey
  field: string
  message: string
}

type TenderRules = Pick<
  TenderDetail,
  "eligibility" | "boq" | "emd_amount" | "emd_exempt_allowed" | "bid_securing_declaration" | "mii_class_required"
>

/** What stops a submit, mirroring the server's checks (declarations, EMD, mandatory criteria, quote). */
export function submitIssues(v: BidFormValues, tender: TenderRules): BidIssue[] {
  const out: BidIssue[] = []
  const comply = new Map(v.technical.compliance.map((c) => [c.criterion_id, c.complies]))
  tender.eligibility
    .filter((c) => c.mandatory && !comply.get(c.id))
    .forEach((c) => out.push({ section: "technical", field: `criterion:${c.id}`, message: `Mandatory: ${c.description}` }))

  if (tender.boq.length) {
    const missing = tender.boq.length - bidTotals(tender.boq, v.financial).priced
    if (missing > 0) out.push({ section: "financial", field: "financial.rates", message: `Quote a rate for ${missing} more BOQ ${missing === 1 ? "line" : "lines"}` })
  } else if (v.financial.lump_sum == null || v.financial.lump_sum <= 0) {
    out.push({ section: "financial", field: "financial.lump_sum", message: "Enter your quoted amount" })
  }

  const needsEmd = (tender.emd_amount ?? 0) > 0 || tender.bid_securing_declaration
  if (needsEmd) {
    const mode = v.emd.mode
    if (!mode) out.push({ section: "emd", field: "emd.mode", message: "Choose how you'll furnish EMD" })
    else if (mode === "exempt") {
      if (!tender.emd_exempt_allowed) out.push({ section: "emd", field: "emd.mode", message: "This tender doesn't allow EMD exemption" })
      else if (!blank(v.emd.exemption_reason)) out.push({ section: "emd", field: "emd.exemption_reason", message: "Give the reason for exemption" })
    } else if (mode === "declaration") {
      if (!tender.bid_securing_declaration) out.push({ section: "emd", field: "emd.mode", message: "This tender doesn't accept a bid-securing declaration" })
    } else {
      if (!blank(v.emd.reference)) out.push({ section: "emd", field: "emd.reference", message: "Enter the instrument or transaction reference" })
      if ((mode === "bg" || mode === "dd") && !blank(v.emd.bank)) out.push({ section: "emd", field: "emd.bank", message: "Enter the issuing bank" })
      if (tender.emd_amount && (v.emd.amount ?? 0) < tender.emd_amount)
        out.push({ section: "emd", field: "emd.amount", message: "EMD amount is below what the tender asks for" })
    }
  }

  if (tender.mii_class_required !== "none") {
    const pct = v.declarations.local_content_pct ?? 0
    const min = tender.mii_class_required === "class_1" ? 50 : 20
    if (pct < min || (tender.mii_class_required === "class_2" && pct <= 20))
      out.push({
        section: "declarations",
        field: "declarations.local_content_pct",
        message: `Local content must be ${tender.mii_class_required === "class_1" ? "at least 50%" : "above 20%"}`,
      })
  }
  if (!v.declarations.no_blacklisting)
    out.push({ section: "declarations", field: "declarations.no_blacklisting", message: "Confirm you are not blacklisted" })
  if (!v.declarations.accept_terms)
    out.push({ section: "declarations", field: "declarations.accept_terms", message: "Accept the tender's terms and conditions" })
  return out
}
