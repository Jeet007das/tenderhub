// Tender wizard model: one zod schema for format and cross-field rules, plus pure helpers for
// GFR 2017 hints, publish readiness, BOQ totals and spreadsheet paste. All pure, all tested.
import { z } from "zod"

import type { Option, TenderDetail, TenderInput } from "@/lib/types"

const optText = (max = 500) => z.string().max(max, `Keep this under ${max} characters`).nullable().optional()
const optNum = (min = 0, max?: number) => {
  let n = z.number({ error: "Enter a number" }).min(min, `Must be at least ${min}`)
  if (max !== undefined) n = n.max(max, `Must be at most ${max}`)
  return n.nullable().optional()
}
const optInt = (min = 0, max?: number) => {
  let n = z.number({ error: "Enter a whole number" }).int("Enter a whole number").min(min, `Must be at least ${min}`)
  if (max !== undefined) n = n.max(max, `Must be at most ${max}`)
  return n.nullable().optional()
}
const optDate = z.string().nullable().optional()

export const criterionSchema = z.object({
  id: z.string(),
  type: z.enum(["financial", "technical", "legal", "other"]),
  description: z.string().trim().min(3, "Describe the criterion"),
  mandatory: z.boolean(),
})

export const boqRowSchema = z.object({
  line_no: z.number(),
  item_code: z.string().max(40).nullable().optional(),
  description: z.string().trim().min(2, "Describe the item"),
  unit: z.string().trim().min(1, "Unit"),
  quantity: z.number({ error: "Qty" }).positive("Qty > 0").nullable(),
  estimated_rate: z.number({ error: "Rate" }).min(0, "Rate ≥ 0").nullable(),
  gst_pct: z.number({ error: "GST" }).min(0).max(28, "GST ≤ 28%").nullable(),
})

export const coverSchema = z.object({
  no: z.number(),
  name: z.string().trim().min(2, "Name the cover"),
  doc_types: z.string().max(100),
})

export const tenderSchema = z
  .object({
    // basics
    title: z.string().trim().min(5, "Title must be at least 5 characters").max(300, "Keep the title under 300 characters"),
    reference_no: optText(60),
    summary: optText(500),
    description: optText(20000),
    procurement_category: z.string().nullable().optional(),
    tender_type: z.string().nullable().optional(),
    form_of_contract: z.string().nullable().optional(),
    tags: z.array(z.string()),
    // location & authority
    state_code: z.string().nullable().optional(),
    district: z.string().nullable().optional(),
    city: optText(100),
    pincode: z
      .string()
      .regex(/^\d{6}$/, "PIN code has 6 digits")
      .or(z.literal(""))
      .nullable()
      .optional(),
    domain_key: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    department: optText(200),
    inviting_authority_name: optText(200),
    inviting_authority_address: optText(400),
    contact_name: optText(120),
    contact_email: z.email("Enter a valid email").or(z.literal("")).nullable().optional(),
    contact_phone: z
      .string()
      .regex(/^[+\d][\d\s-]{7,16}$/, "Enter a valid phone number")
      .or(z.literal(""))
      .nullable()
      .optional(),
    // critical dates
    doc_download_start: optDate,
    doc_download_end: optDate,
    clarification_start: optDate,
    clarification_end: optDate,
    bid_submission_start: optDate,
    bid_submission_end: optDate,
    bid_opening_at: optDate,
    prebid_meeting_at: optDate,
    prebid_meeting_place: optText(200),
    bid_opening_place: optText(200),
    // fees & EMD
    estimated_value: optNum(0),
    tender_fee: optNum(0),
    tender_fee_exempt_allowed: z.boolean(),
    emd_type: z.enum(["fixed", "percentage"]),
    emd_amount: optNum(0),
    emd_percentage: optNum(0, 100),
    emd_exempt_allowed: z.boolean(),
    bid_securing_declaration: z.boolean(),
    performance_security_pct: optNum(0, 100),
    bid_validity_days: optInt(1, 365),
    period_of_work_days: optInt(1, 3650),
    mse_preference: z.boolean(),
    mii_class_required: z.enum(["none", "class_1", "class_2"]),
    startup_relaxation: z.boolean(),
    // eligibility
    min_turnover_cr: optNum(0),
    min_experience_years: optInt(0, 100),
    similar_work_value_cr: optNum(0),
    eligibility: z.array(criterionSchema),
    // BOQ
    boq: z.array(boqRowSchema),
    // evaluation
    covers: z.number().int().min(1).max(3),
    cover_details: z.array(coverSchema),
    evaluation_method: z.enum(["l1", "qcbs", "lcs"]),
    tech_weight: optNum(0, 100),
    fin_weight: optNum(0, 100),
    min_tech_score: optNum(0, 100),
    reverse_auction: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const after = (a?: string | null, b?: string | null) => Boolean(a && b && new Date(a) > new Date(b))
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message })
    if (after(v.doc_download_start, v.doc_download_end)) issue("doc_download_end", "Download end must be after its start")
    if (after(v.clarification_start, v.clarification_end)) issue("clarification_end", "Clarification end must be after its start")
    if (after(v.clarification_end, v.bid_submission_end)) issue("clarification_end", "Clarifications must close before bid submission ends")
    if (after(v.bid_submission_start, v.bid_submission_end)) issue("bid_submission_end", "Submission end must be after submission start")
    if (after(v.bid_submission_end, v.bid_opening_at)) issue("bid_opening_at", "Bid opening must be on or after submission end")
    if (v.prebid_meeting_at && v.bid_submission_end && !after(v.bid_submission_end, v.prebid_meeting_at))
      issue("prebid_meeting_at", "Pre-bid meeting must be before submission ends")
    if (v.evaluation_method === "qcbs") {
      const tw = v.tech_weight ?? 0
      const fw = v.fin_weight ?? 0
      if (tw + fw !== 100) issue("fin_weight", `Weights must add up to 100 (now ${tw + fw})`)
      if (tw > 80) issue("tech_weight", "GFR 192 caps the technical weight at 80")
    }
    if (v.emd_type === "percentage" && v.emd_percentage == null) issue("emd_percentage", "Enter the EMD percentage")
  })

export type TenderFormValues = z.infer<typeof tenderSchema>
export type CriterionForm = z.infer<typeof criterionSchema>
export type BoqRow = z.infer<typeof boqRowSchema>
export type CoverRow = z.infer<typeof coverSchema>

// ---------------------------------------------------------------- steps

export const STEPS = [
  {
    key: "basics",
    label: "Basics",
    description: "Title, type and scope",
    fields: ["title", "reference_no", "summary", "description", "procurement_category", "tender_type", "form_of_contract", "tags"],
  },
  {
    key: "location",
    label: "Location & authority",
    description: "Where, which domain, who",
    fields: [
      "state_code", "district", "city", "pincode", "domain_key", "category", "department",
      "inviting_authority_name", "inviting_authority_address", "contact_name", "contact_email", "contact_phone",
    ],
  },
  {
    key: "dates",
    label: "Critical dates",
    description: "Submission, opening, pre-bid",
    fields: [
      "doc_download_start", "doc_download_end", "clarification_start", "clarification_end", "bid_submission_start",
      "bid_submission_end", "bid_opening_at", "prebid_meeting_at", "prebid_meeting_place", "bid_opening_place",
    ],
  },
  {
    key: "fees",
    label: "Fees & EMD",
    description: "Value, EMD, security, preferences",
    fields: [
      "estimated_value", "tender_fee", "tender_fee_exempt_allowed", "emd_type", "emd_amount", "emd_percentage",
      "emd_exempt_allowed", "bid_securing_declaration", "performance_security_pct", "bid_validity_days",
      "period_of_work_days", "mse_preference", "mii_class_required", "startup_relaxation",
    ],
  },
  {
    key: "eligibility",
    label: "Eligibility",
    description: "Who can bid",
    fields: ["min_turnover_cr", "min_experience_years", "similar_work_value_cr", "eligibility"],
  },
  { key: "boq", label: "Bill of quantities", description: "Items, quantities, rates", fields: ["boq"] },
  {
    key: "evaluation",
    label: "Evaluation & covers",
    description: "L1, QCBS, covers",
    fields: ["covers", "cover_details", "evaluation_method", "tech_weight", "fin_weight", "min_tech_score", "reverse_auction"],
  },
  { key: "documents", label: "Documents", description: "NIT, drawings, specs", fields: [] },
  { key: "review", label: "Review & publish", description: "Check and go live", fields: [] },
] as const satisfies readonly { key: string; label: string; description: string; fields: readonly string[] }[]

export type StepKey = (typeof STEPS)[number]["key"]

/** Which step owns a field. Accepts server paths like "boq.0.quantity" or "eligibility[2]". */
export function stepForField(field: string): StepKey {
  const root = field.split(/[.[]/)[0]
  if (root === "emd" || root === "documents") return root === "emd" ? "fees" : "documents"
  for (const step of STEPS) if ((step.fields as readonly string[]).includes(root)) return step.key
  return "review"
}

// ---------------------------------------------------------------- options (fallbacks when /meta/enums is unavailable)

export const FALLBACK_OPTIONS: Record<string, Option[]> = {
  procurement_categories: [
    { value: "goods", label: "Goods" },
    { value: "works", label: "Works" },
    { value: "services", label: "Services" },
    { value: "consultancy", label: "Consultancy" },
  ],
  tender_types: [
    { value: "open", label: "Open tender" },
    { value: "limited", label: "Limited tender" },
    { value: "single", label: "Single tender" },
    { value: "global", label: "Global tender" },
    { value: "eoi", label: "Expression of interest" },
    { value: "rfp", label: "Request for proposal" },
    { value: "rfq", label: "Request for quotation" },
    { value: "reverse_auction", label: "Reverse auction" },
  ],
  forms_of_contract: [
    { value: "item_rate", label: "Item rate" },
    { value: "lump_sum", label: "Lump sum" },
    { value: "percentage", label: "Percentage" },
    { value: "supply", label: "Supply" },
    { value: "service", label: "Service" },
    { value: "turnkey", label: "Turnkey" },
    { value: "epc", label: "EPC" },
  ],
  mii_classes: [
    { value: "none", label: "No local-content requirement" },
    { value: "class_1", label: "Class-I local supplier (≥ 50%)" },
    { value: "class_2", label: "Class-II local supplier (> 20%)" },
  ],
}

export const UNITS = ["Nos", "Sqm", "Cum", "Rmt", "Km", "Kg", "MT", "Ltr", "Set", "LS", "Month", "Day", "Hour"]

export const CRITERION_TYPES: Option[] = [
  { value: "financial", label: "Financial" },
  { value: "technical", label: "Technical" },
  { value: "legal", label: "Legal" },
  { value: "other", label: "Other" },
]

export function defaultCovers(n: number): CoverRow[] {
  if (n <= 1) return [{ no: 1, name: "Fee / PreQual / Technical / Finance", doc_types: ".pdf,.xlsx" }]
  if (n === 2)
    return [
      { no: 1, name: "Fee / PreQual / Technical", doc_types: ".pdf" },
      { no: 2, name: "Finance", doc_types: ".xlsx" },
    ]
  return [
    { no: 1, name: "Fee / PreQual", doc_types: ".pdf" },
    { no: 2, name: "Technical", doc_types: ".pdf" },
    { no: 3, name: "Finance", doc_types: ".xlsx" },
  ]
}

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10)
}

export function emptyTender(): TenderFormValues {
  return {
    title: "",
    reference_no: "",
    summary: "",
    description: "",
    procurement_category: null,
    tender_type: "open",
    form_of_contract: null,
    tags: [],
    state_code: null,
    district: null,
    city: "",
    pincode: "",
    domain_key: null,
    category: null,
    department: "",
    inviting_authority_name: "",
    inviting_authority_address: "",
    contact_name: "",
    contact_email: "",
    contact_phone: "",
    doc_download_start: null,
    doc_download_end: null,
    clarification_start: null,
    clarification_end: null,
    bid_submission_start: null,
    bid_submission_end: null,
    bid_opening_at: null,
    prebid_meeting_at: null,
    prebid_meeting_place: "",
    bid_opening_place: "",
    estimated_value: null,
    tender_fee: 0,
    tender_fee_exempt_allowed: true,
    emd_type: "fixed",
    emd_amount: null,
    emd_percentage: null,
    emd_exempt_allowed: true,
    bid_securing_declaration: false,
    performance_security_pct: 5,
    bid_validity_days: 90,
    period_of_work_days: null,
    mse_preference: true,
    mii_class_required: "none",
    startup_relaxation: false,
    min_turnover_cr: null,
    min_experience_years: null,
    similar_work_value_cr: null,
    eligibility: [],
    boq: [],
    covers: 2,
    cover_details: defaultCovers(2),
    evaluation_method: "l1",
    tech_weight: null,
    fin_weight: null,
    min_tech_score: null,
    reverse_auction: false,
  }
}

// ---------------------------------------------------------------- mapping

const s = (v: string | null | undefined) => v ?? ""

export function fromTender(t: TenderDetail): TenderFormValues {
  const base = emptyTender()
  return {
    ...base,
    title: t.title ?? "",
    reference_no: s(t.reference_no),
    summary: s(t.summary),
    description: s(t.description),
    procurement_category: t.procurement_category ?? null,
    tender_type: t.tender_type ?? "open",
    form_of_contract: t.form_of_contract ?? null,
    tags: t.tags ?? [],
    state_code: t.state_code ?? null,
    district: t.district ?? null,
    city: s(t.city),
    pincode: s(t.pincode),
    domain_key: t.domain_key ?? null,
    category: t.category ?? null,
    department: s(t.department),
    inviting_authority_name: s(t.inviting_authority_name),
    inviting_authority_address: s(t.inviting_authority_address),
    contact_name: s(t.contact_name),
    contact_email: s(t.contact_email),
    contact_phone: s(t.contact_phone),
    doc_download_start: t.doc_download_start,
    doc_download_end: t.doc_download_end,
    clarification_start: t.clarification_start,
    clarification_end: t.clarification_end,
    bid_submission_start: t.bid_submission_start,
    bid_submission_end: t.bid_submission_end,
    bid_opening_at: t.bid_opening_at,
    prebid_meeting_at: t.prebid_meeting_at,
    prebid_meeting_place: s(t.prebid_meeting_place),
    bid_opening_place: s(t.bid_opening_place),
    estimated_value: t.estimated_value,
    tender_fee: t.tender_fee,
    tender_fee_exempt_allowed: t.tender_fee_exempt_allowed ?? false,
    emd_type: t.emd_type ?? "fixed",
    emd_amount: t.emd_amount,
    emd_percentage: t.emd_percentage,
    emd_exempt_allowed: t.emd_exempt_allowed ?? false,
    bid_securing_declaration: t.bid_securing_declaration ?? false,
    performance_security_pct: t.performance_security_pct,
    bid_validity_days: t.bid_validity_days,
    period_of_work_days: t.period_of_work_days,
    mse_preference: t.mse_preference ?? false,
    mii_class_required: t.mii_class_required ?? "none",
    startup_relaxation: t.startup_relaxation ?? false,
    min_turnover_cr: t.min_turnover_cr,
    min_experience_years: t.min_experience_years,
    similar_work_value_cr: t.similar_work_value_cr,
    eligibility: (t.eligibility ?? []).map((c) => ({ ...c, id: c.id || newId() })),
    boq: (t.boq ?? []).map((r, i) => ({
      line_no: r.line_no ?? i + 1,
      item_code: r.item_code ?? "",
      description: r.description,
      unit: r.unit,
      quantity: r.quantity,
      estimated_rate: r.estimated_rate,
      gst_pct: r.gst_pct,
    })),
    covers: t.covers || 1,
    cover_details: t.cover_details?.length ? t.cover_details : defaultCovers(t.covers || 1),
    evaluation_method: t.evaluation_method ?? "l1",
    tech_weight: t.tech_weight,
    fin_weight: t.fin_weight,
    min_tech_score: t.min_tech_score,
    reverse_auction: t.reverse_auction ?? false,
  }
}

const nul = (v: string | null | undefined) => (v === undefined || v === null || v.trim() === "" ? null : v.trim())

/** Form values → TenderInput for POST/PATCH. Empty strings become null, BOQ lines are renumbered. */
export function toPayload(v: TenderFormValues): TenderInput {
  const emd = computeEmd(v)
  return {
    title: v.title.trim(),
    summary: nul(v.summary),
    description: nul(v.description),
    procurement_category: v.procurement_category ?? undefined,
    tender_type: v.tender_type ?? undefined,
    form_of_contract: v.form_of_contract ?? null,
    tags: v.tags,
    state_code: v.state_code ?? undefined,
    district: v.district ?? null,
    city: nul(v.city),
    pincode: nul(v.pincode),
    domain_key: v.domain_key ?? undefined,
    category: v.category ?? null,
    department: nul(v.department),
    inviting_authority_name: nul(v.inviting_authority_name),
    inviting_authority_address: nul(v.inviting_authority_address),
    contact_name: nul(v.contact_name),
    contact_email: nul(v.contact_email),
    contact_phone: nul(v.contact_phone),
    doc_download_start: v.doc_download_start ?? null,
    doc_download_end: v.doc_download_end ?? null,
    clarification_start: v.clarification_start ?? null,
    clarification_end: v.clarification_end ?? null,
    bid_submission_start: v.bid_submission_start ?? null,
    bid_submission_end: v.bid_submission_end ?? null,
    bid_opening_at: v.bid_opening_at ?? null,
    prebid_meeting_at: v.prebid_meeting_at ?? null,
    prebid_meeting_place: nul(v.prebid_meeting_place),
    bid_opening_place: nul(v.bid_opening_place),
    estimated_value: v.estimated_value ?? null,
    tender_fee: v.tender_fee ?? null,
    tender_fee_exempt_allowed: v.tender_fee_exempt_allowed,
    emd_type: v.emd_type,
    emd_amount: emd,
    emd_percentage: v.emd_type === "percentage" ? (v.emd_percentage ?? null) : null,
    emd_exempt_allowed: v.emd_exempt_allowed,
    bid_securing_declaration: v.bid_securing_declaration,
    performance_security_pct: v.performance_security_pct ?? null,
    bid_validity_days: v.bid_validity_days ?? null,
    period_of_work_days: v.period_of_work_days ?? null,
    mse_preference: v.mse_preference,
    mii_class_required: v.mii_class_required,
    startup_relaxation: v.startup_relaxation,
    min_turnover_cr: v.min_turnover_cr ?? null,
    min_experience_years: v.min_experience_years ?? null,
    similar_work_value_cr: v.similar_work_value_cr ?? null,
    eligibility: v.eligibility.map((c) => ({ ...c, description: c.description.trim() })),
    boq: v.boq.map((r, i) => ({
      line_no: i + 1,
      item_code: nul(r.item_code),
      description: r.description.trim(),
      unit: r.unit,
      quantity: r.quantity ?? 0,
      estimated_rate: r.estimated_rate ?? 0,
      gst_pct: r.gst_pct ?? 0,
      amount: lineAmount(r),
    })),
    covers: v.covers,
    cover_details: v.cover_details.slice(0, v.covers).map((c, i) => ({ ...c, no: i + 1 })),
    evaluation_method: v.evaluation_method,
    tech_weight: v.evaluation_method === "qcbs" ? (v.tech_weight ?? null) : null,
    fin_weight: v.evaluation_method === "qcbs" ? (v.fin_weight ?? null) : null,
    min_tech_score: v.min_tech_score ?? null,
    reverse_auction: v.reverse_auction,
  }
}

// ---------------------------------------------------------------- money & BOQ

export function lineAmount(r: Pick<BoqRow, "quantity" | "estimated_rate">): number {
  return round2((r.quantity ?? 0) * (r.estimated_rate ?? 0))
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function boqTotals(rows: Pick<BoqRow, "quantity" | "estimated_rate" | "gst_pct">[]) {
  let subtotal = 0
  let gst = 0
  for (const r of rows) {
    const amt = lineAmount(r)
    subtotal += amt
    gst += (amt * (r.gst_pct ?? 0)) / 100
  }
  return { subtotal: round2(subtotal), gst: round2(gst), total: round2(subtotal + gst) }
}

/** EMD in rupees, whether entered as a fixed amount or a percentage of the estimate. */
export function computeEmd(v: Pick<TenderFormValues, "emd_type" | "emd_amount" | "emd_percentage" | "estimated_value">): number | null {
  if (v.emd_type === "percentage") {
    if (v.emd_percentage == null || v.estimated_value == null) return null
    return round2((v.estimated_value * v.emd_percentage) / 100)
  }
  return v.emd_amount ?? null
}

/** GFR 170: EMD should be 2–5% of the estimate. Returns null when either value is missing. */
export function emdRatio(v: Parameters<typeof computeEmd>[0]): { pct: number; ok: boolean } | null {
  const emd = computeEmd(v)
  if (emd == null || !v.estimated_value) return null
  const pct = (emd / v.estimated_value) * 100
  return { pct: round2(pct), ok: pct >= 2 && pct <= 5 }
}

/**
 * Parse rows pasted from Excel/Sheets (tab separated).
 * Columns: [item code], description, unit, quantity, rate, [gst %]. A header row is skipped.
 */
export function parseTsv(text: string, startLine = 1): BoqRow[] {
  const toNum = (s: string | undefined) => {
    if (s === undefined) return null
    const n = Number(s.replace(/[₹,\s%]/g, ""))
    return Number.isFinite(n) && s.trim() !== "" ? n : null
  }
  const rows: BoqRow[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue
    let cells = raw.split("\t").map((c) => c.trim())
    if (cells.length < 4) continue
    // Without an item-code column the 3rd cell is already the quantity.
    const hasCode = cells.length >= 6 || (cells.length === 5 && toNum(cells[2]) === null)
    if (!hasCode) cells = ["", ...cells]
    const [code, description, unit, qty, rate, gst] = cells
    const quantity = toNum(qty)
    if (quantity === null) continue // header or junk row
    rows.push({
      line_no: startLine + rows.length,
      item_code: code || "",
      description,
      unit: unit || "Nos",
      quantity,
      estimated_rate: toNum(rate) ?? 0,
      gst_pct: toNum(gst) ?? 18,
    })
  }
  return rows
}

// ---------------------------------------------------------------- GFR hints & publish readiness

export type HintLevel = "ok" | "warn" | "error"
export interface Hint {
  level: HintLevel
  text: string
  field?: string
}

const DAY = 86_400_000

/** Minimum days between publishing and the bid deadline, as the server checks them (GFR 2017 rule 161). */
const MIN_BID_DAYS: Record<string, number> = { open: 21, limited: 21, global: 28 }
const DEFAULT_MIN_BID_DAYS = 7

export function minBidDays(tenderType: string | null | undefined): number {
  return MIN_BID_DAYS[tenderType ?? ""] ?? DEFAULT_MIN_BID_DAYS
}

function minBidLabel(tenderType: string | null | undefined): string {
  if (tenderType === "global") return "global tenders"
  if (tenderType === "open" || tenderType === "limited") return "open and limited tenders"
  return "this tender type"
}

/** Live GFR 2017 hints for the dates step. Publishing happens "now", so the bid window counts from today. */
export function dateHints(v: TenderFormValues, now = new Date()): Hint[] {
  const hints: Hint[] = []
  const minDays = minBidDays(v.tender_type)
  if (v.bid_submission_end) {
    const days = Math.floor((new Date(v.bid_submission_end).getTime() - now.getTime()) / DAY)
    const label = minBidLabel(v.tender_type)
    hints.push(
      days >= minDays
        ? { level: "ok", text: `${days} days to bid if published today (GFR minimum for ${label}: ${minDays}).`, field: "bid_submission_end" }
        : {
            level: "error",
            text: `Only ${Math.max(days, 0)} days to bid if published today. GFR 161 needs at least ${minDays} for ${label}.`,
            field: "bid_submission_end",
          },
    )
  } else {
    hints.push({ level: "warn", text: "Set the bid submission end date.", field: "bid_submission_end" })
  }
  if (v.bid_opening_at && v.bid_submission_end) {
    hints.push(
      new Date(v.bid_opening_at) >= new Date(v.bid_submission_end)
        ? { level: "ok", text: "Bid opening is after submission closes.", field: "bid_opening_at" }
        : { level: "error", text: "Bid opening must not be before submission closes.", field: "bid_opening_at" },
    )
  }
  if (v.prebid_meeting_at && v.bid_submission_end) {
    hints.push(
      new Date(v.prebid_meeting_at) < new Date(v.bid_submission_end)
        ? { level: "ok", text: "Pre-bid meeting is before the deadline (GFR 173 asks for its date).", field: "prebid_meeting_at" }
        : { level: "error", text: "Pre-bid meeting must happen before bid submission ends.", field: "prebid_meeting_at" },
    )
  } else if (!v.prebid_meeting_at) {
    hints.push({ level: "warn", text: "No pre-bid meeting set. GFR 173 recommends stating one.", field: "prebid_meeting_at" })
  }
  return hints
}

export interface Issue {
  field: string
  message: string
  step: StepKey
}

/** Everything that would stop a publish, grouped by step. Mirrors the server's checks. */
export function publishIssues(v: TenderFormValues, now = new Date()): Issue[] {
  const out: Issue[] = []
  const need = (field: keyof TenderFormValues, message: string) => {
    const val = v[field]
    if (val === null || val === undefined || (typeof val === "string" && val.trim() === "")) {
      out.push({ field, message, step: stepForField(field) })
    }
  }
  need("title", "Add a title")
  need("description", "Describe the scope of work")
  need("procurement_category", "Choose the tender category")
  need("tender_type", "Choose the tender type")
  need("form_of_contract", "Choose the form of contract")
  need("state_code", "Choose the state")
  need("district", "Choose the district")
  need("domain_key", "Choose the domain")
  need("category", "Choose the category")
  need("bid_submission_end", "Set the bid submission end date")
  need("bid_opening_at", "Set the bid opening date")
  need("estimated_value", "Enter the estimated value")
  need("bid_validity_days", "Enter the bid validity period")
  need("contact_email", "Enter a contact email")
  if (computeEmd(v) == null && !v.bid_securing_declaration) {
    out.push({ field: "emd_amount", message: "Enter the EMD (or accept a bid-securing declaration)", step: "fees" })
  }
  for (const h of dateHints(v, now)) {
    if (h.level === "error" && h.field) out.push({ field: h.field, message: h.text, step: "dates" })
  }
  const parsed = tenderSchema.safeParse(v)
  if (!parsed.success) {
    for (const e of parsed.error.issues) {
      const field = e.path.map(String).join(".")
      if (!out.some((o) => o.field === field && o.message === e.message)) {
        out.push({ field, message: e.message, step: stepForField(field) })
      }
    }
  }
  if (v.evaluation_method === "qcbs" && v.covers < 2) {
    out.push({ field: "covers", message: "QCBS needs separate technical and financial covers (2 or more)", step: "evaluation" })
  }
  return out
}
