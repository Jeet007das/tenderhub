// Types mirror docs/API_CONTRACT.md. JSON keys are snake_case on purpose: no mapping layer.

export type UUID = string
export type ISODate = string

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown; request_id: string }
}

// ---------- Identity ----------
export type OrgType = "platform" | "buyer" | "vendor"
export type UserStatus = "invited" | "pending_verification" | "active" | "suspended"

export interface OrgRef {
  id: UUID
  name: string
  type: OrgType
  state_code?: string | null
  is_demo?: boolean
}

export interface RoleRef {
  key: string
  name: string
}

export interface Me {
  id: UUID
  email: string
  full_name: string
  phone: string | null
  designation: string | null
  avatar_document_id: UUID | null
  status: UserStatus
  email_verified: boolean
  organization: OrgRef | null
  roles: RoleRef[]
  permissions: string[]
  features: Record<string, boolean>
  is_super_admin: boolean
  created_at: ISODate
  last_login_at: ISODate | null
}

export interface LoginResponse {
  access_token: string
  token_type: "bearer"
  expires_in: number
  user: Me
  /** Sign out after this many seconds without activity (0 or absent: never). */
  idle_timeout_seconds?: number
}

export interface PublicConfig {
  app_name: string
  self_registration: boolean
  email_verification_required: boolean
}

export interface NavItem {
  key: string
  label: string
  icon: string
  path: string
}

export interface NavGroup {
  key: string
  label: string
  items: NavItem[]
}

export interface Navigation {
  groups: NavGroup[]
}

export interface Session {
  id: UUID
  user_agent: string
  ip: string
  created_at: ISODate
  last_used_at: ISODate | null
  current: boolean
}

export interface Organization {
  id: UUID
  name: string
  type: OrgType
  state_code: string | null
  city: string | null
  address: string | null
  gstin: string | null
  pan: string | null
  udyam_number: string | null
  domains: string[]
  states_served: string[]
  turnover_cr: number | null
  msme: boolean
  startup: boolean
  is_demo: boolean
  member_count: number
  created_at: ISODate
}

export interface ApiToken {
  id: UUID
  name: string
  prefix: string
  created_at: ISODate
  last_used_at: ISODate | null
  expires_at: ISODate | null
  token?: string
}

export interface AdminUser {
  id: UUID
  email: string
  full_name: string
  status: UserStatus
  roles: RoleRef[]
  organization: OrgRef | null
  designation: string | null
  avatar_document_id: UUID | null
  last_login_at: ISODate | null
  created_at: ISODate
}

export interface Role {
  id: UUID
  key: string
  name: string
  description: string
  level: number
  is_system: boolean
  permissions: string[]
  user_count: number
}

export interface PermissionGroup {
  module: string
  permissions: { code: string; description: string }[]
}

export interface MenuItem {
  key: string
  label: string
  icon: string
  path: string
  group: string
  sort_order: number
  permission: string | null
  feature: string | null
  is_visible: boolean
  role_keys: string[]
  is_lockout_protected: boolean
}

export interface Feature {
  key: string
  name: string
  description: string
  module: string
  enabled: boolean
  role_keys: string[]
  updated_at: ISODate | null
  updated_by_email: string | null
}

// ---------- Tender ----------
export type TenderStatus = "draft" | "published" | "closed" | "under_evaluation" | "awarded" | "cancelled"
export type BidStatus =
  | "draft"
  | "submitted"
  | "withdrawn"
  | "technically_qualified"
  | "disqualified"
  | "awarded"
  | "not_awarded"

export interface Option {
  value: string
  label: string
}

export interface StateMeta {
  code: string
  name: string
  kind: "state" | "ut"
  region: string
  tile_x: number
  tile_y: number
  capital: string
  districts: string[]
}

export interface DomainMeta {
  key: string
  name: string
  icon: string
  categories: string[]
}

export interface Enums {
  tender_types: Option[]
  procurement_categories: Option[]
  forms_of_contract: Option[]
  evaluation_methods: Option[]
  tender_statuses: Option[]
  bid_statuses: Option[]
  emd_modes: Option[]
  mii_classes: Option[]
  document_kinds: Option[]
}

export interface TenderCard {
  id: UUID
  reference_no: string
  title: string
  summary: string | null
  /** null for a listing imported from another portal: bids and questions go there. */
  buyer_org_id: UUID | null
  buyer_org_name: string
  state_code: string
  state_name: string
  district: string | null
  domain_key: string
  domain_name: string
  category: string | null
  procurement_category: string
  tender_type: string
  estimated_value: number | null
  emd_amount: number | null
  emd_exempt_allowed: boolean
  published_at: ISODate | null
  bid_submission_end: ISODate | null
  status: TenderStatus
  days_left: number | null
  is_watched: boolean
  tags: string[]
  bid_count: number
  is_demo: boolean
  source?: "manual" | "import"
  source_portal?: string | null
  source_url?: string | null
}

export interface EligibilityCriterion {
  id: string
  type: "financial" | "technical" | "legal" | "other"
  description: string
  mandatory: boolean
}

export interface BoqItem {
  line_no: number
  item_code: string | null
  description: string
  unit: string
  quantity: number
  estimated_rate: number
  gst_pct: number
  amount?: number
}

export interface CoverDetail {
  no: number
  name: string
  doc_types: string
}

export interface TenderDocumentRef {
  document_id: UUID
  kind: string
  title: string
  filename: string
  size: number
}

export interface Corrigendum {
  id: UUID
  number: number
  summary: string
  changes: { field: string; label: string; old: unknown; new: unknown }[]
  issued_at: ISODate
  issued_by_name: string | null
}

export interface TenderDetail extends TenderCard {
  description: string | null
  department: string | null
  inviting_authority_name: string | null
  inviting_authority_address: string | null
  city: string | null
  pincode: string | null
  form_of_contract: string | null
  covers: number
  cover_details: CoverDetail[]
  evaluation_method: "l1" | "qcbs" | "lcs"
  tech_weight: number | null
  fin_weight: number | null
  min_tech_score: number | null
  reverse_auction: boolean
  tender_fee: number | null
  tender_fee_exempt_allowed: boolean
  emd_type: "fixed" | "percentage"
  emd_percentage: number | null
  bid_securing_declaration: boolean
  performance_security_pct: number | null
  bid_validity_days: number | null
  period_of_work_days: number | null
  mse_preference: boolean
  mii_class_required: "none" | "class_1" | "class_2"
  startup_relaxation: boolean
  min_turnover_cr: number | null
  min_experience_years: number | null
  similar_work_value_cr: number | null
  eligibility: EligibilityCriterion[]
  doc_download_start: ISODate | null
  doc_download_end: ISODate | null
  clarification_start: ISODate | null
  clarification_end: ISODate | null
  bid_submission_start: ISODate | null
  bid_opening_at: ISODate | null
  prebid_meeting_at: ISODate | null
  prebid_meeting_place: string | null
  bid_opening_place: string | null
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  boq: BoqItem[]
  documents: TenderDocumentRef[]
  corrigenda: Corrigendum[]
  award: {
    bid_id: UUID
    vendor_org_id: UUID
    vendor_org_name: string
    amount: number
    awarded_at: ISODate
    remarks: string | null
  } | null
  counts: { bids: number; clarifications: number; watchers: number; views: number }
  viewer?: {
    is_watched: boolean
    my_bid: { id: UUID; status: BidStatus } | null
    can_edit: boolean
    can_publish: boolean
    can_bid: boolean
    can_evaluate: boolean
  }
  created_by: UUID | null
  created_by_name: string | null
  created_at: ISODate
  updated_at: ISODate
  version: number
  financial_opened: boolean
}

export type TenderInput = Partial<
  Omit<
    TenderDetail,
    | "id"
    | "status"
    | "documents"
    | "corrigenda"
    | "award"
    | "counts"
    | "viewer"
    | "created_by"
    | "created_by_name"
    | "created_at"
    | "updated_at"
    | "version"
    | "financial_opened"
    | "days_left"
    | "is_watched"
    | "bid_count"
    | "buyer_org_id"
    | "buyer_org_name"
    | "state_name"
    | "domain_name"
    | "is_demo"
  >
>

export interface Facet {
  key: string
  label: string
  count: number
}

export interface SearchResponse extends Page<TenderCard> {
  facets: {
    states: Facet[]
    domains: Facet[]
    statuses: Facet[]
    tender_types: Facet[]
    procurement_categories: Facet[]
  }
}

export interface Clarification {
  id: UUID
  question: string
  answer: string | null
  asked_by_label: string
  asked_at: ISODate
  answered_at: ISODate | null
  is_public: boolean
  mine: boolean
}

export interface BidSummary {
  id: UUID
  tender_id: UUID
  tender_reference_no: string
  tender_title: string
  buyer_org_name: string
  state_code: string
  bid_submission_end: ISODate | null
  status: BidStatus
  quoted_amount: number | null
  total_amount: number | null
  submitted_at: ISODate | null
  rank: number | null
}

export interface BidEvaluation {
  qualified: boolean | null
  tech_score: number | null
  fin_score: number | null
  total_score: number | null
  rank: number | null
  remarks: string | null
  mse_preference_eligible: boolean
}

export interface BidDetail {
  id: UUID
  tender: TenderCard
  vendor_org_id: UUID
  vendor_org_name: string
  status: BidStatus
  technical: {
    compliance: { criterion_id: string; complies: boolean; remarks: string }[]
    experience_years: number | null
    turnover_cr: number | null
    similar_works: { title: string; client: string; value_cr: number; year: number }[]
    approach: string | null
  }
  financial: {
    items: { line_no: number; rate: number; amount: number }[]
    quoted_amount: number | null
    gst_amount: number | null
    total_amount: number | null
  } | null
  emd: {
    mode: "bg" | "dd" | "online" | "exempt" | "declaration" | null
    reference: string | null
    bank: string | null
    amount: number | null
    exemption_reason: string | null
  }
  declarations: {
    mii_class: string | null
    local_content_pct: number | null
    udyam_number: string | null
    no_blacklisting: boolean
    accept_terms: boolean
  }
  documents: { document_id: UUID; title: string; filename: string; size: number }[]
  evaluation: BidEvaluation | null
  submitted_at: ISODate | null
  version: number
}

export interface BidForEvaluation extends BidSummary {
  vendor_org_name: string
  vendor_msme: boolean
  technical: BidDetail["technical"]
  evaluation: BidEvaluation | null
  financial: BidDetail["financial"]
  mse_preference_eligible: boolean
}

export interface SavedSearch {
  id: UUID
  name: string
  filters: Record<string, unknown>
  alert_enabled: boolean
  alert_frequency: "instant" | "daily"
  created_at: ISODate
  last_alerted_at: ISODate | null
  new_matches: number
}

export interface CalendarEvent {
  id: string
  tender_id: UUID
  reference_no: string
  title: string
  type: "bid_submission_end" | "bid_opening" | "prebid_meeting" | "clarification_end"
  at: ISODate
  state_code: string
}

export interface Recommendation extends TenderCard {
  match_score: number
  reasons: string[]
}

// ---------- Documents ----------
export type DocumentKind = "avatar" | "tender_document" | "bid_document" | "knowledge" | "org_document"

export interface DocumentOut {
  id: UUID
  filename: string
  title: string | null
  content_type: string
  size: number
  kind: DocumentKind
  visibility: "public" | "org" | "private"
  owner_user_id: UUID
  owner_org_id: UUID | null
  linked_entity_type: string | null
  linked_entity_id: UUID | null
  sha256: string
  created_at: ISODate
}

// ---------- Notifications & audit ----------
export interface AppNotification {
  id: UUID
  type: string
  title: string
  body: string
  link: string | null
  read_at: ISODate | null
  created_at: ISODate
}

export interface AuditEntry {
  id: string
  at: ISODate
  actor_id: UUID | null
  actor_email: string | null
  action: string
  entity_type: string
  entity_id: string | null
  summary: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  ip: string | null
  user_agent: string | null
  /** "ui_agent" when the change was made by the UI agent on the actor's behalf. */
  via?: string | null
  agent_run_id?: string | null
}

// ---------- AI ----------
export interface AiModel {
  key: string
  label: string
  provider: "openai" | "bedrock" | "ollama" | "fake"
  supports_tools: boolean
  is_default: boolean
}

/** Something the assistant remembers about the signed-in user, from a chat or added by them. */
export interface MemoryItem {
  id: UUID
  content: string
  source: "chat" | "manual"
  session_id: UUID | null
  created_at: ISODate
  updated_at: ISODate
}

export interface MemoryState {
  /** The user's own switch. */
  enabled: boolean
  /** Memory is on for this TenderHub (an administrator can turn it off for everyone). */
  available: boolean
  limit: number
  items: MemoryItem[]
}

export interface ChatSession {
  id: UUID
  title: string
  model_key: string
  tender_id: UUID | null
  created_at: ISODate
  updated_at: ISODate
  message_count: number
}

export interface Citation {
  type: "tender" | "document" | "knowledge"
  id: string
  title: string
  url: string | null
  snippet: string
}

export interface ToolCall {
  name: string
  summary: string
  status: "started" | "finished" | "failed" | "cancelled"
  duration_ms?: number
  /** Set on the assistant message of a UI-agent run: its activity is loaded from /ai/agent/runs. */
  run_id?: string
}

export interface ChatMessage {
  id: UUID
  role: "user" | "assistant"
  content: string
  citations: Citation[]
  tool_calls: ToolCall[]
  model_key: string | null
  created_at: ISODate
  feedback: number | null
  /** Stored outcome: ok, error, or interrupted (the stream was cut off before the answer finished). */
  status?: "ok" | "error" | "interrupted"
  /** Charts, tables and stat tiles shown with the answer (MCP-UI resources, drawn natively). */
  ui?: UiResource[]
}

// ---------- MCP-UI resources (backend: tenderhub_common/ui_resources.py) ----------
export const UI_MIME = "application/vnd.tenderhub.ui+json"
export type UiUnit = "count" | "inr" | "pct" | "days" | "number"
export type UiChartType =
  | "bar"
  | "hbar"
  | "stacked_bar"
  | "line"
  | "area"
  | "stacked_area"
  | "pie"
  | "donut"
  | "scatter"
  | "radar"
  | "radial"
  | "funnel"
  | "treemap"
  | "composed"
export interface UiSeries {
  key: string
  label: string
  unit: UiUnit
  type?: "bar" | "line" | "area"
}
type UiRow = Record<string, string | number | null>
interface UiSpecBase {
  version: 1
  title: string
  subtitle?: string
  link?: string
  source?: string
}
export interface UiChartSpec extends UiSpecBase {
  kind: "chart"
  type: UiChartType
  x: { key: string; label: string }
  series: UiSeries[]
  rows: UiRow[]
  unit: UiUnit
}
export interface UiTableSpec extends UiSpecBase {
  kind: "table"
  columns: { key: string; label: string; unit?: UiUnit }[]
  rows: UiRow[]
}
export interface UiStatsSpec extends UiSpecBase {
  kind: "stats"
  items: { label: string; value: number | string; unit: UiUnit; hint?: string }[]
}
export type UiSpec = UiChartSpec | UiTableSpec | UiStatsSpec
export interface UiResource {
  uri: string
  mimeType: string
  name: string
  /** What it shows, in words: the screen-reader text and the fallback. */
  text: string
  spec: UiSpec
}

// ---------- MCP tools ----------
export interface McpTool {
  id: UUID | null
  name: string
  title: string
  description: string
  source: "builtin" | "custom"
  input_schema: Record<string, unknown>
  read_only: boolean
  enabled: boolean
  required_permission: string | null
  service: string | null
  method: string | null
  path_template: string | null
  query_params: string[]
  created_by_email: string | null
  updated_at: ISODate | null
}

// ---------- CSV import (/api/tenders/import) ----------

export type ImportMode = "listing" | "draft"
export type ImportAction = "create" | "update" | "unchanged" | "error"

export interface ImportIssue {
  field: string
  message: string
}

export interface ImportRow {
  /** Spreadsheet row number: the header is row 1. */
  row: number
  reference_no: string | null
  title: string | null
  state_code: string | null
  bid_submission_end: ISODate | null
  status: TenderStatus | null
  action: ImportAction
  tender_id: UUID | null
  errors: ImportIssue[]
  warnings: ImportIssue[]
}

export interface ImportSummary {
  total: number
  valid: number
  errors: number
  create: number
  update: number
  unchanged: number
  warnings: number
}

export interface ImportResult {
  dry_run: boolean
  mode: ImportMode
  filename: string
  columns: string[]
  ignored_columns: string[]
  summary: ImportSummary
  rows: ImportRow[]
  batch_id: UUID | null
}

export interface ImportBatch {
  id: UUID
  filename: string
  mode: ImportMode
  source_portal: string | null
  created_by_name: string | null
  total_rows: number
  created_count: number
  updated_count: number
  skipped_count: number
  created_at: ISODate
}

export interface ImportColumn {
  field: string
  aliases: string[]
  required_for: ImportMode[]
}

// ---------- UI agent (docs/UI_AGENT_CONTRACT.md) ----------
export interface AgentStatus {
  available: boolean
  reason: "permission" | "feature" | "disabled" | "blocked" | "api_token" | null
  session_verified: boolean
  budget: { day_usd: number; day_limit_usd: number; run_limit_usd: number; max_actions: number }
  models: { router: string; planner: string; executor: string }
  communication: "blocked" | "approval"
}

export interface AgentChallenge {
  algorithm: "SHA-1" | "SHA-256" | "SHA-512"
  challenge: string
  maxnumber?: number
  salt: string
  signature: string
}

export interface AgentSessionOut {
  session_id: string
  tab_id: string
  verified_at: ISODate
  expires_at: ISODate
}

export interface AgentFormState {
  id: string
  values: Record<string, unknown>
  errors: Record<string, string>
  dirty: boolean
  step?: string
}

export interface AgentPageState {
  path: string
  route_id: string | null
  title: string
  forms: AgentFormState[]
  actions: string[]
  data?: Record<string, unknown>
  /** Buttons, tabs, links and switches on screen, by visible name (agent/controls.ts). */
  controls?: AgentControl[]
  /** What is wrong on screen right now (agent/problems.ts), when anything is. */
  problems?: AgentProblems
}

export interface AgentControl {
  role: string
  name: string
  state?: "selected" | "on" | "off"
  href?: string
  count?: number
}

export interface AgentProblems {
  blocking: boolean
  fields: { name: string | null; label: string; message: string }[]
  alerts: { tone: "error" | "warning"; text: string }[]
  states: { kind: string; text: string }[]
  toasts: { type: "error" | "warning"; title: string; description?: string }[]
  api: { method: string; path: string; status: number; code: string; message: string; fields?: Record<string, string> }[]
  runtime: string[]
  dialogs: string[]
  save?: string
}

export interface AgentRouteSpec {
  id: string
  path: string
  title: string
  description?: string
  query?: Record<string, string>
}

export type AgentFieldType =
  | "string"
  | "text"
  | "number"
  | "integer"
  | "boolean"
  | "date"
  | "datetime"
  | "enum"
  | "string[]"
  | "object[]"

export interface AgentFieldSpec {
  name: string
  label: string
  type: AgentFieldType
  required?: boolean
  options?: { value: string; label: string }[]
  options_source?: string
  depends_on?: string
  step?: string
  description?: string
}

export interface AgentFormSpec {
  id: string
  title: string
  route_ids: string[]
  fields: AgentFieldSpec[]
  notes?: string
}

export interface AgentActionSpec {
  id: string
  label: string
  route_ids: string[]
  description?: string
  args?: Record<string, string>
}

export interface AgentManifest {
  app: string
  routes: AgentRouteSpec[]
  forms: AgentFormSpec[]
  actions: AgentActionSpec[]
}

export interface AgentRunIn {
  chat_id: string | null
  message: string
  tab_id: string
  model_key?: string | null
  page: AgentPageState
  app: AgentManifest
  mode?: "app"
}

export type AgentActionName = "navigate" | "fill_form" | "press" | "click" | "read_view" | "highlight"

export interface AgentActionResult {
  ok: boolean
  error?: string
  message?: string
  path?: string
  route_id?: string | null
  set?: string[]
  errors?: Record<string, string>
  skipped?: Record<string, string>
  detail?: unknown
  /** click: the control that was clicked. */
  clicked?: { role: string; name: string }
  /** click with no match: what is clickable on the page instead. */
  controls?: AgentControl[]
  /** What went wrong during the action (toasts, failed requests, field errors…). */
  problems?: AgentProblems
  page: AgentPageState
}

export type AgentResumeIn =
  | { tab_id: string; interrupt_id: string; kind: "action_result"; result: AgentActionResult }
  | { tab_id: string; interrupt_id: string; kind: "approval"; decision: "approve" | "reject"; values?: Record<string, unknown> }
  | { tab_id: string; interrupt_id: string; kind: "answer"; text: string }

export type AgentValueSource = "you" | "tenderhub" | "calculated" | "memory" | "knowledge"

export interface AgentPlanValue {
  field: string
  label: string
  value: unknown
  source: AgentValueSource
}

export type AgentStepStatus = "pending" | "running" | "done" | "failed" | "skipped" | "waiting"

export interface AgentPlanStep {
  id: string
  action: AgentActionName
  label: string
  reason: string
  risk: "low" | "high" | "blocked"
  status: AgentStepStatus
  values?: AgentPlanValue[]
}

export interface AgentPlan {
  summary: string
  steps: AgentPlanStep[]
}

export interface AgentCost {
  usd: number
  input_tokens: number
  output_tokens: number
  models: string[]
}

export type AgentInterrupt =
  | { kind: "action"; id: string; name: AgentActionName; args: Record<string, unknown>; step_id: string }
  | { kind: "approval"; id: string; step_id: string; title: string; summary: string; risk: "high"; values?: AgentPlanValue[] }
  | { kind: "question"; id: string; text: string }

export type AgentOutcome = "success" | "interrupt" | "cancelled" | "blocked"

export type AgentRunStatus = "running" | "waiting" | "success" | "failed" | "cancelled" | "blocked"

export type AgentStepKind =
  | "thinking"
  | "plan"
  | "action"
  | "data"
  | "check"
  | "question"
  | "approval"
  | "answer"
  | "error"
  | "info"

export interface AgentStepOut {
  seq: number
  kind: AgentStepKind
  name: string
  label: string
  detail: Record<string, unknown>
  ok: boolean | null
  duration_ms: number | null
  at: ISODate
}

export interface AgentRunOut {
  id: string
  chat_id: string
  user_id: string
  user_email: string
  session_id: string | null
  tab_id: string
  message: string
  status: AgentRunStatus
  plan: AgentPlan | null
  answer: string
  cost: AgentCost
  models: Record<string, string>
  error_code: string | null
  started_at: ISODate
  finished_at: ISODate | null
  message_id?: string | null
  /** What a waiting run waits for (null otherwise), so an approval or question survives a reload. */
  interrupt?: AgentInterrupt | null
  steps?: AgentStepOut[]
}

export interface AgentSessionRow {
  id: string
  user_id: string
  user_email: string
  sid: string | null
  tab_id: string
  verified_at: ISODate | null
  last_seen_at: ISODate
  ended_at: ISODate | null
  end_reason: string | null
  runs: number
  cost_usd: number
  user_agent: string | null
}

export interface AgentAdminSummary {
  active_sessions: number
  runs_today: number
  cost_today_usd: number
  failures_today: number
  blocked_users: number
}
