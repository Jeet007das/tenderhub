"""Request and response models. Field names follow docs/API_CONTRACT.md section 5."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from .enums import (
    AlertFrequency,
    BidStatus,
    DocumentKind,
    EligibilityType,
    EmdMode,
    EmdType,
    EvaluationMethod,
    FormOfContract,
    MiiClass,
    ProcurementCategory,
    TenderStatus,
    TenderType,
)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------- tender parts ----------


class CoverDetail(Strict):
    no: int = Field(ge=1, le=3)
    name: str = Field(max_length=120)
    doc_types: str = Field(default=".pdf", max_length=120)


class EligibilityItem(Strict):
    id: str = Field(max_length=40)
    type: EligibilityType = "other"
    description: str = Field(max_length=1000)
    mandatory: bool = True


class BoqLine(Strict):
    line_no: int = Field(ge=1, le=10_000)
    item_code: str | None = Field(default=None, max_length=40)
    description: str = Field(max_length=500)
    unit: str = Field(default="Nos", max_length=30)
    quantity: float = Field(ge=0, le=1e12)
    estimated_rate: float = Field(ge=0, le=1e12)
    gst_pct: float = Field(default=18, ge=0, le=100)
    amount: float | None = None  # read-only; computed


class DocumentRef(Strict):
    document_id: uuid.UUID
    kind: DocumentKind = "other"
    title: str = Field(default="", max_length=200)
    filename: str = Field(default="", max_length=255)
    size: int = Field(default=0, ge=0)


class TenderInput(Strict):
    """POST /tenders and PATCH /tenders/{id}. Every field optional; drafts can be saved incomplete."""

    title: str | None = Field(default=None, min_length=3, max_length=300)
    summary: str | None = Field(default=None, max_length=600)
    description: str | None = Field(default=None, max_length=20_000)
    department: str | None = Field(default=None, max_length=200)
    inviting_authority_name: str | None = Field(default=None, max_length=200)
    inviting_authority_address: str | None = Field(default=None, max_length=400)
    state_code: str | None = Field(default=None, min_length=2, max_length=2)
    district: str | None = Field(default=None, max_length=100)
    city: str | None = Field(default=None, max_length=100)
    pincode: str | None = Field(default=None, pattern=r"^\d{6}$")
    domain_key: str | None = Field(default=None, max_length=40)
    category: str | None = Field(default=None, max_length=100)
    procurement_category: ProcurementCategory | None = None
    tender_type: TenderType | None = None
    form_of_contract: FormOfContract | None = None
    covers: int | None = Field(default=None, ge=1, le=3)
    cover_details: list[CoverDetail] | None = Field(default=None, max_length=3)
    evaluation_method: EvaluationMethod | None = None
    tech_weight: int | None = Field(default=None, ge=0, le=100)
    fin_weight: int | None = Field(default=None, ge=0, le=100)
    min_tech_score: int | None = Field(default=None, ge=0, le=100)
    reverse_auction: bool | None = None
    estimated_value: float | None = Field(default=None, ge=0, le=1e13)
    tender_fee: float | None = Field(default=None, ge=0, le=1e9)
    tender_fee_exempt_allowed: bool | None = None
    emd_amount: float | None = Field(default=None, ge=0, le=1e12)
    emd_type: EmdType | None = None
    emd_percentage: float | None = Field(default=None, ge=0, le=100)
    emd_exempt_allowed: bool | None = None
    bid_securing_declaration: bool | None = None
    performance_security_pct: float | None = Field(default=None, ge=0, le=100)
    bid_validity_days: int | None = Field(default=None, ge=1, le=730)
    period_of_work_days: int | None = Field(default=None, ge=1, le=7300)
    mse_preference: bool | None = None
    mii_class_required: MiiClass | None = None
    startup_relaxation: bool | None = None
    min_turnover_cr: float | None = Field(default=None, ge=0, le=1e6)
    min_experience_years: int | None = Field(default=None, ge=0, le=100)
    similar_work_value_cr: float | None = Field(default=None, ge=0, le=1e6)
    eligibility: list[EligibilityItem] | None = Field(default=None, max_length=50)
    doc_download_start: datetime | None = None
    doc_download_end: datetime | None = None
    clarification_start: datetime | None = None
    clarification_end: datetime | None = None
    bid_submission_start: datetime | None = None
    bid_submission_end: datetime | None = None
    bid_opening_at: datetime | None = None
    prebid_meeting_at: datetime | None = None
    prebid_meeting_place: str | None = Field(default=None, max_length=300)
    bid_opening_place: str | None = Field(default=None, max_length=300)
    contact_name: str | None = Field(default=None, max_length=120)
    contact_email: str | None = Field(default=None, max_length=200)
    contact_phone: str | None = Field(default=None, max_length=40)
    tags: list[str] | None = Field(default=None, max_length=20)
    boq: list[BoqLine] | None = Field(default=None, max_length=500)
    # Read-only: the server generates the reference number. Accepted so a form that echoes it back can still save,
    # and never applied.
    reference_no: str | None = Field(default=None, max_length=60)
    documents: list[DocumentRef] | None = Field(default=None, max_length=50)


class TenderCard(BaseModel):
    id: uuid.UUID
    reference_no: str
    title: str
    summary: str
    buyer_org_id: uuid.UUID | None
    buyer_org_name: str
    state_code: str | None
    state_name: str | None
    district: str | None
    domain_key: str | None
    domain_name: str | None
    category: str | None
    procurement_category: str | None
    tender_type: str | None
    estimated_value: float | None
    emd_amount: float
    emd_exempt_allowed: bool
    published_at: datetime | None
    bid_submission_end: datetime | None
    status: TenderStatus
    days_left: int | None
    is_watched: bool = False
    tags: list[str]
    bid_count: int = 0
    is_demo: bool
    source: str = "manual"  # manual | import
    source_portal: str | None = None
    source_url: str | None = None


class CorrigendumChange(BaseModel):
    field: str
    label: str
    old: Any
    new: Any


class CorrigendumOut(BaseModel):
    id: uuid.UUID
    number: int
    summary: str
    changes: list[CorrigendumChange]
    issued_at: datetime
    issued_by_name: str | None


class AwardOut(BaseModel):
    bid_id: uuid.UUID
    vendor_org_id: uuid.UUID | None
    vendor_org_name: str | None
    amount: float | None
    awarded_at: datetime | None
    remarks: str | None


class Counts(BaseModel):
    bids: int = 0
    clarifications: int = 0
    watchers: int = 0
    views: int = 0


class MyBid(BaseModel):
    id: uuid.UUID
    status: BidStatus


class Viewer(BaseModel):
    is_watched: bool = False
    my_bid: MyBid | None = None
    can_edit: bool = False
    can_publish: bool = False
    can_bid: bool = False
    can_evaluate: bool = False


class TenderDetail(TenderCard):
    description: str
    department: str | None
    inviting_authority_name: str | None
    inviting_authority_address: str | None
    city: str | None
    pincode: str | None
    form_of_contract: str | None
    covers: int
    cover_details: list[dict[str, Any]]
    evaluation_method: str
    tech_weight: int | None
    fin_weight: int | None
    min_tech_score: int | None
    reverse_auction: bool
    currency: str
    tender_fee: float
    tender_fee_exempt_allowed: bool
    emd_type: str
    emd_percentage: float | None
    bid_securing_declaration: bool
    performance_security_pct: float | None
    bid_validity_days: int | None
    period_of_work_days: int | None
    mse_preference: bool
    mii_class_required: str
    startup_relaxation: bool
    min_turnover_cr: float | None
    min_experience_years: int | None
    similar_work_value_cr: float | None
    eligibility: list[dict[str, Any]]
    doc_download_start: datetime | None
    doc_download_end: datetime | None
    clarification_start: datetime | None
    clarification_end: datetime | None
    bid_submission_start: datetime | None
    bid_opening_at: datetime | None
    prebid_meeting_at: datetime | None
    prebid_meeting_place: str | None
    bid_opening_place: str | None
    contact_name: str | None
    contact_email: str | None
    contact_phone: str | None
    boq: list[BoqLine]
    documents: list[DocumentRef]
    corrigenda: list[CorrigendumOut]
    award: AwardOut | None
    counts: Counts
    viewer: Viewer | None = None
    cancel_reason: str | None
    financial_opened: bool
    created_by: uuid.UUID | None
    created_by_name: str | None
    created_at: datetime
    updated_at: datetime
    version: int


class FieldIssue(BaseModel):
    field: str
    message: str


class PublishResult(BaseModel):
    tender: TenderDetail
    warnings: list[FieldIssue]


class CorrigendumIn(Strict):
    summary: str = Field(min_length=5, max_length=2000)
    changes: dict[str, Any] = Field(min_length=1)


class CancelIn(Strict):
    reason: str = Field(min_length=5, max_length=2000)


class WatchOut(BaseModel):
    is_watched: bool


class FacetBucket(BaseModel):
    key: str
    label: str
    count: int


class Facets(BaseModel):
    states: list[FacetBucket]
    domains: list[FacetBucket]
    statuses: list[FacetBucket]
    tender_types: list[FacetBucket]
    procurement_categories: list[FacetBucket]


class SearchResponse(BaseModel):
    items: list[TenderCard]
    total: int
    page: int
    page_size: int
    facets: Facets


class Suggestion(BaseModel):
    id: uuid.UUID
    reference_no: str
    title: str
    state_code: str | None


class EvaluationQueueItem(TenderCard):
    submitted_bids: int
    evaluated_bids: int
    financial_opened: bool


# ---------- clarifications ----------


class ClarificationOut(BaseModel):
    id: uuid.UUID
    question: str
    answer: str | None
    asked_by_label: str
    asked_at: datetime
    answered_at: datetime | None
    is_public: bool
    mine: bool


class ClarificationIn(Strict):
    question: str = Field(min_length=5, max_length=4000)


class AnswerIn(Strict):
    answer: str = Field(min_length=2, max_length=8000)
    is_public: bool = True


# ---------- bids ----------


class ComplianceItem(Strict):
    criterion_id: str = Field(max_length=40)
    complies: bool
    remarks: str | None = Field(default=None, max_length=1000)


class SimilarWork(Strict):
    title: str = Field(max_length=300)
    client: str | None = Field(default=None, max_length=200)
    value_cr: float | None = Field(default=None, ge=0)
    year: int | None = Field(default=None, ge=1950, le=2100)


class BidTechnical(Strict):
    compliance: list[ComplianceItem] = Field(default_factory=list, max_length=100)
    experience_years: int | None = Field(default=None, ge=0, le=150)
    turnover_cr: float | None = Field(default=None, ge=0)
    similar_works: list[SimilarWork] = Field(default_factory=list, max_length=50)
    approach: str | None = Field(default=None, max_length=10_000)


class FinancialLine(Strict):
    line_no: int = Field(ge=1)
    rate: float | None = Field(default=None, ge=0, le=1e12)
    amount: float | None = None  # read-only; rate x BOQ quantity


class BidFinancial(Strict):
    items: list[FinancialLine] = Field(default_factory=list, max_length=500)
    quoted_amount: float | None = Field(default=None, ge=0, le=1e13)  # used when the tender has no BOQ
    gst_amount: float | None = None
    total_amount: float | None = None


class BidEmd(Strict):
    mode: EmdMode | None = None
    reference: str | None = Field(default=None, max_length=120)
    bank: str | None = Field(default=None, max_length=120)
    amount: float | None = Field(default=None, ge=0, le=1e12)
    exemption_reason: str | None = Field(default=None, max_length=500)


class BidDeclarations(Strict):
    mii_class: MiiClass | None = None
    local_content_pct: float | None = Field(default=None, ge=0, le=100)
    udyam_number: str | None = Field(default=None, max_length=40)
    no_blacklisting: bool = False
    accept_terms: bool = False


class BidDocument(Strict):
    document_id: uuid.UUID
    title: str = Field(default="", max_length=200)
    filename: str = Field(default="", max_length=255)
    size: int = Field(default=0, ge=0)


class BidPatch(Strict):
    technical: BidTechnical | None = None
    financial: BidFinancial | None = None
    emd: BidEmd | None = None
    declarations: BidDeclarations | None = None
    documents: list[BidDocument] | None = Field(default=None, max_length=50)


class BidEvaluationOut(BaseModel):
    qualified: bool | None
    tech_score: float | None
    fin_score: float | None
    total_score: float | None
    rank: int | None
    remarks: str | None
    mse_preference_eligible: bool


class BidSummary(BaseModel):
    id: uuid.UUID
    tender_id: uuid.UUID
    tender_reference_no: str
    tender_title: str
    buyer_org_name: str
    state_code: str | None
    bid_submission_end: datetime | None
    status: BidStatus
    quoted_amount: float | None
    total_amount: float | None
    submitted_at: datetime | None
    rank: int | None


class BidDetail(BaseModel):
    id: uuid.UUID
    tender: TenderCard
    vendor_org_id: uuid.UUID
    vendor_org_name: str
    status: BidStatus
    technical: dict[str, Any]
    financial: dict[str, Any] | None
    emd: dict[str, Any]
    declarations: dict[str, Any]
    documents: list[dict[str, Any]]
    evaluation: BidEvaluationOut | None
    submitted_at: datetime | None
    version: int


class BidForEvaluation(BidSummary):
    vendor_org_id: uuid.UUID
    vendor_org_name: str
    vendor_msme: bool
    technical: dict[str, Any]
    emd: dict[str, Any]
    declarations: dict[str, Any]
    documents: list[dict[str, Any]]
    evaluation: BidEvaluationOut | None
    financial: dict[str, Any] | None
    mse_preference_eligible: bool


class CriterionScore(Strict):
    criterion_id: str = Field(max_length=40)
    score: float = Field(ge=0, le=100)
    remarks: str | None = Field(default=None, max_length=1000)


class EvaluateIn(Strict):
    qualified: bool
    tech_score: float | None = Field(default=None, ge=0, le=100)
    criteria_scores: list[CriterionScore] | None = Field(default=None, max_length=100)
    remarks: str | None = Field(default=None, max_length=4000)


class AwardIn(Strict):
    bid_id: uuid.UUID
    amount: float = Field(gt=0, le=1e13)
    remarks: str | None = Field(default=None, max_length=4000)


# ---------- saved searches ----------


class SavedSearchIn(Strict):
    name: str = Field(min_length=2, max_length=120)
    filters: dict[str, Any] = Field(default_factory=dict)
    alert_enabled: bool = True
    alert_frequency: AlertFrequency = "instant"


class SavedSearchPatch(Strict):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    filters: dict[str, Any] | None = None
    alert_enabled: bool | None = None
    alert_frequency: AlertFrequency | None = None


class SavedSearchOut(BaseModel):
    id: uuid.UUID
    name: str
    filters: dict[str, Any]
    alert_enabled: bool
    alert_frequency: AlertFrequency
    created_at: datetime
    last_alerted_at: datetime | None
    new_matches: int


# ---------- metrics ----------


class TrendPoint(BaseModel):
    month: str
    published: int
    value: float


class Overview(BaseModel):
    active_tenders: int
    active_value: float
    closing_this_week: int
    published_this_month: int
    published_last_month: int
    awarded_value_ytd: float
    avg_bids_per_tender: float
    total_tenders: int
    states_covered: int
    trend: list[TrendPoint]
    my: dict[str, Any]


class StateMetric(BaseModel):
    state_code: str
    state_name: str
    region: str
    tile_x: int
    tile_y: int
    count: int
    active: int
    value: float


class DomainMetric(BaseModel):
    domain_key: str
    domain_name: str
    icon: str
    count: int
    active: int
    value: float


class TimelinePoint(BaseModel):
    month: str
    published: int
    awarded: int
    value: float


class StatusCount(BaseModel):
    status: str
    count: int


class TopBuyer(BaseModel):
    org_id: uuid.UUID | None
    org_name: str
    state_code: str | None
    count: int
    value: float


class ValueBand(BaseModel):
    band: str
    min: float
    max: float | None
    count: int


class RecentAward(BaseModel):
    tender_id: uuid.UUID
    reference_no: str
    title: str
    vendor_org_name: str | None
    amount: float | None
    estimated_value: float | None
    discount_pct: float | None
    awarded_at: datetime | None


class Market(BaseModel):
    awarded_count: int
    avg_discount_pct: float | None
    median_bids: float | None
    discount_distribution: list[dict[str, Any]]
    top_winners: list[dict[str, Any]]
    competition_by_domain: list[dict[str, Any]]
    recent_awards: list[RecentAward]


class BidderMetrics(BaseModel):
    submitted: int
    won: int
    lost: int
    pending: int
    win_rate: float | None
    value_won: float
    by_domain: list[dict[str, Any]]
    by_month: list[dict[str, Any]]


class CalendarEvent(BaseModel):
    id: str
    tender_id: uuid.UUID
    reference_no: str
    title: str
    type: str
    at: datetime
    state_code: str | None


class Recommendation(TenderCard):
    match_score: int
    reasons: list[str]


# ---------- CSV import ----------


class ImportRowOut(BaseModel):
    row: int  # the spreadsheet row number: the header is row 1, so the first tender is row 2
    reference_no: str | None
    title: str | None
    state_code: str | None
    bid_submission_end: datetime | None
    status: str | None  # the status the tender will have: published | closed | draft
    action: str  # create | update | unchanged | error
    tender_id: uuid.UUID | None = None
    errors: list[FieldIssue] = Field(default_factory=list)
    warnings: list[FieldIssue] = Field(default_factory=list)


class ImportSummary(BaseModel):
    total: int
    valid: int
    errors: int
    create: int
    update: int
    unchanged: int
    warnings: int


class ImportResult(BaseModel):
    dry_run: bool
    mode: str
    filename: str
    columns: list[str]  # recognised columns, as canonical field names
    ignored_columns: list[str]
    summary: ImportSummary
    rows: list[ImportRowOut]
    batch_id: uuid.UUID | None = None


class ImportBatchOut(BaseModel):
    id: uuid.UUID
    filename: str
    mode: str
    source_portal: str | None
    created_by_name: str | None
    total_rows: int
    created_count: int
    updated_count: int
    skipped_count: int
    created_at: datetime


class ImportColumn(BaseModel):
    field: str
    aliases: list[str]  # column names accepted for this field (case, spaces and punctuation are ignored)
    required_for: list[str]  # the modes that need this column: listing | draft
