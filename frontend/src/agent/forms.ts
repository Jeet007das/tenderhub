// The forms and named actions the agent may use, with the tender wizard's fields described for the model
// (they mirror components/wizard/schema.ts). Loaded on demand: see buildManifest in ./catalog.
import { FALLBACK_OPTIONS, STEPS } from "@/components/wizard/schema"
import type { AgentActionSpec, AgentFieldSpec, AgentFormSpec } from "@/lib/types"

// ---------------------------------------------------------------- forms

const DATE_FIELDS = new Set([
  "doc_download_start",
  "doc_download_end",
  "clarification_start",
  "clarification_end",
  "bid_submission_start",
  "bid_submission_end",
  "bid_opening_at",
  "prebid_meeting_at",
])

const opts = (key: string) => (FALLBACK_OPTIONS[key] ?? []).map((o) => ({ value: o.value, label: o.label }))

/** Fields of the tender wizard: scalars, plus the three row tables (eligibility, boq, cover_details) as object[]. */
const WIZARD_FIELDS: Omit<AgentFieldSpec, "step">[] = [
  { name: "title", label: "Tender title", type: "string", required: true, description: "5–300 characters" },
  { name: "summary", label: "Short summary", type: "text", description: "Up to 500 characters" },
  { name: "description", label: "Description / scope of work", type: "text" },
  { name: "procurement_category", label: "Procurement category", type: "enum", options: opts("procurement_categories") },
  { name: "tender_type", label: "Tender type", type: "enum", options: opts("tender_types") },
  { name: "form_of_contract", label: "Form of contract", type: "enum", options: opts("forms_of_contract") },
  { name: "tags", label: "Tags", type: "string[]" },
  { name: "state_code", label: "State", type: "enum", options_source: "list_states", description: "State code, e.g. MH" },
  { name: "district", label: "District", type: "string", depends_on: "state_code", description: "A district of the chosen state (list_states lists them)" },
  { name: "city", label: "City / town", type: "string" },
  { name: "pincode", label: "PIN code", type: "string", description: "6 digits" },
  { name: "domain_key", label: "Domain", type: "enum", options_source: "list_domains", description: "Domain key, e.g. roads-highways or civil-works" },
  { name: "category", label: "Category", type: "string", depends_on: "domain_key", description: "A category of the chosen domain (list_domains lists them)" },
  { name: "department", label: "Department", type: "string" },
  { name: "inviting_authority_name", label: "Inviting authority", type: "string" },
  { name: "inviting_authority_address", label: "Inviting authority address", type: "text", description: "Up to 400 characters" },
  { name: "contact_name", label: "Contact person", type: "string" },
  { name: "contact_email", label: "Contact email", type: "string" },
  { name: "contact_phone", label: "Contact phone", type: "string" },
  { name: "doc_download_start", label: "Document download starts", type: "datetime" },
  { name: "doc_download_end", label: "Document download ends", type: "datetime" },
  { name: "clarification_start", label: "Clarifications open", type: "datetime" },
  { name: "clarification_end", label: "Clarifications close", type: "datetime", description: "Before bid submission ends" },
  { name: "bid_submission_start", label: "Bid submission starts", type: "datetime" },
  { name: "bid_submission_end", label: "Bid submission ends", type: "datetime" },
  { name: "bid_opening_at", label: "Bid opening", type: "datetime", description: "On or after submission end" },
  { name: "prebid_meeting_at", label: "Pre-bid meeting", type: "datetime", description: "Before submission ends" },
  { name: "prebid_meeting_place", label: "Pre-bid meeting place", type: "string" },
  { name: "bid_opening_place", label: "Bid opening place", type: "string" },
  { name: "estimated_value", label: "Estimated value (₹)", type: "number", description: "Rupees, e.g. 24000000 for ₹2.4 crore" },
  { name: "tender_fee", label: "Tender fee (₹)", type: "number" },
  { name: "tender_fee_exempt_allowed", label: "Tender fee exemption allowed (MSE)", type: "boolean" },
  { name: "emd_type", label: "EMD type", type: "enum", options: [{ value: "fixed", label: "Fixed amount" }, { value: "percentage", label: "Percentage of value" }] },
  { name: "emd_amount", label: "EMD amount (₹)", type: "number", description: "When EMD type is fixed" },
  { name: "emd_percentage", label: "EMD (% of value)", type: "number", description: "When EMD type is percentage; 0–100" },
  { name: "emd_exempt_allowed", label: "EMD exemption allowed (MSE)", type: "boolean" },
  { name: "bid_securing_declaration", label: "Bid securing declaration instead of EMD", type: "boolean" },
  { name: "performance_security_pct", label: "Performance security (%)", type: "number" },
  { name: "bid_validity_days", label: "Bid validity (days)", type: "integer" },
  { name: "period_of_work_days", label: "Period of work (days)", type: "integer" },
  { name: "mse_preference", label: "MSE purchase preference", type: "boolean" },
  { name: "mii_class_required", label: "Make in India class", type: "enum", options: opts("mii_classes") },
  { name: "startup_relaxation", label: "Startup relaxation", type: "boolean" },
  { name: "min_turnover_cr", label: "Minimum turnover (₹ crore)", type: "number" },
  { name: "min_experience_years", label: "Minimum experience (years)", type: "integer" },
  { name: "similar_work_value_cr", label: "Similar work value (₹ crore)", type: "number" },
  {
    name: "eligibility",
    label: "Eligibility criteria (rows)",
    type: "object[]",
    description:
      'The full list, replacing the old one. Each row {type: financial|technical|legal|other, description, mandatory: true|false}, e.g. [{"type":"financial","description":"Average annual turnover of ₹5 crore in the last 3 years","mandatory":true}]',
  },
  {
    name: "boq",
    label: "Bill of quantities (rows)",
    type: "object[]",
    description:
      'The full list, replacing the old one. Each row {item_code?, description, unit, quantity, estimated_rate (₹ per unit), gst_pct (0–28, default 18)}, e.g. [{"description":"Bituminous concrete 40 mm","unit":"cum","quantity":1200,"estimated_rate":9500,"gst_pct":18}]',
  },
  { name: "covers", label: "Number of covers", type: "integer", description: "1–3; QCBS needs 2 or more. Setting it resets cover_details to the standard covers" },
  {
    name: "cover_details",
    label: "Cover details (rows)",
    type: "object[]",
    description:
      'Optional; one row per cover, in order: {name, doc_types (file extensions, e.g. ".pdf" or ".pdf,.xlsx")}. The row count sets covers. Leave it out to use the standard covers',
  },
  {
    name: "evaluation_method",
    label: "Evaluation method",
    type: "enum",
    options: [
      { value: "l1", label: "L1 (lowest price)" },
      { value: "qcbs", label: "QCBS (quality and cost)" },
      { value: "lcs", label: "Least cost selection" },
    ],
  },
  { name: "tech_weight", label: "Technical weight (%)", type: "number", description: "QCBS only; ≤ 80" },
  { name: "fin_weight", label: "Financial weight (%)", type: "number", description: "QCBS only; tech + fin = 100" },
  { name: "min_tech_score", label: "Minimum technical score", type: "number" },
  { name: "reverse_auction", label: "Reverse auction", type: "boolean" },
]

const stepOf = (name: string): string | undefined =>
  STEPS.find((s) => (s.fields as readonly string[]).includes(name))?.key

export const TENDER_WIZARD_FIELDS: AgentFieldSpec[] = WIZARD_FIELDS.map((f) => ({
  ...f,
  ...(DATE_FIELDS.has(f.name) ? { type: "datetime" as const } : {}),
  step: stepOf(f.name),
}))

/** Field names the wizard registers, and parent → child pairs (a new state clears the district). */
export const TENDER_WIZARD_FIELD_NAMES = TENDER_WIZARD_FIELDS.map((f) => f.name)
export const TENDER_WIZARD_DEPENDS: Record<string, string> = Object.fromEntries(
  TENDER_WIZARD_FIELDS.filter((f) => f.depends_on).map((f) => [f.name, f.depends_on as string]),
)

export const FORMS: AgentFormSpec[] = [
  {
    id: "tender_wizard",
    title: "Tender wizard (create or edit a draft tender)",
    route_ids: ["manage.tenders.new", "manage.tenders.id.edit"],
    fields: TENDER_WIZARD_FIELDS,
    notes:
      "Steps: " +
      STEPS.map((s) => s.key).join(", ") +
      ". All fields live in one form, so any field can be filled from any step. Dates are ISO 8601 with the " +
      "+05:30 offset (IST), e.g. 2027-01-15T17:00:00+05:30. Amounts are plain rupees (₹2.4 crore = 24000000). " +
      "A new tender is created only by tender.save_draft (title needed, ≥ 5 characters); after that the page " +
      "moves to the edit route and every change autosaves. The reference number is generated by the server " +
      "and is read-only. Row tables (eligibility, boq, cover_details) take the whole list at once: send every row " +
      "you want kept. Documents are uploaded by the user, not the agent.",
  },
]

export const ACTIONS: AgentActionSpec[] = [
  { id: "tender.goto_step", label: "Go to wizard step", route_ids: ["manage.tenders.new", "manage.tenders.id.edit"], args: { step: STEPS.map((s) => s.key).join(" | ") } },
  { id: "tender.next", label: "Next step", route_ids: ["manage.tenders.new", "manage.tenders.id.edit"], description: "Validates the current step, then moves on (creates the draft on a new tender)" },
  { id: "tender.save_draft", label: "Save draft", route_ids: ["manage.tenders.new", "manage.tenders.id.edit"], description: "Creates the draft (new tender) or saves it now" },
  { id: "tender.publish", label: "Publish tender", route_ids: ["manage.tenders.id.edit"], description: "Publishes a saved draft to bidders" },
  { id: "tender.watch", label: "Add to watchlist", route_ids: ["tenders.id"], description: "Watch the tender shown on the page" },
  { id: "tender.unwatch", label: "Remove from watchlist", route_ids: ["tenders.id"] },
  { id: "feature.toggle", label: "Turn a feature on or off", route_ids: ["admin.features"], args: { key: "feature key", enabled: "true | false" } },
]
