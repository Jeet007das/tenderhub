"""Tender service tables (schema "tender")."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    Computed,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TSVECTOR, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
from tenderhub_common.db import schema_metadata

SCHEMA = "tender"


class Base(DeclarativeBase):
    metadata = schema_metadata(SCHEMA)


# Generated, weighted full-text vector. Every function here is immutable, as Postgres requires.
SEARCH_VECTOR_SQL = (
    "setweight(to_tsvector('english'::regconfig, coalesce(reference_no, '')), 'A') || "
    "setweight(to_tsvector('english'::regconfig, coalesce(title, '')), 'A') || "
    "setweight(to_tsvector('english'::regconfig, coalesce(buyer_org_name, '')), 'B') || "
    "setweight(to_tsvector('english'::regconfig, coalesce(tags_text, '')), 'B') || "
    "setweight(to_tsvector('english'::regconfig, coalesce(summary, '') || ' ' || coalesce(description, '')), 'C')"
)


def _uuid() -> uuid.UUID:
    return uuid.uuid4()


class Tender(Base):
    __tablename__ = "tenders"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    reference_no: Mapped[str] = mapped_column(String(64), unique=True)
    title: Mapped[str] = mapped_column(String(300))
    summary: Mapped[str] = mapped_column(String(600), default="")
    description: Mapped[str] = mapped_column(Text, default="")

    buyer_org_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    buyer_org_name: Mapped[str] = mapped_column(String(200), default="")
    department: Mapped[str | None] = mapped_column(String(200))
    inviting_authority_name: Mapped[str | None] = mapped_column(String(200))
    inviting_authority_address: Mapped[str | None] = mapped_column(String(400))

    state_code: Mapped[str | None] = mapped_column(String(2), index=True)
    district: Mapped[str | None] = mapped_column(String(100))
    city: Mapped[str | None] = mapped_column(String(100))
    pincode: Mapped[str | None] = mapped_column(String(10))

    domain_key: Mapped[str | None] = mapped_column(String(40), index=True)
    category: Mapped[str | None] = mapped_column(String(100))
    procurement_category: Mapped[str | None] = mapped_column(String(20))
    tender_type: Mapped[str | None] = mapped_column(String(20))
    form_of_contract: Mapped[str | None] = mapped_column(String(20))
    covers: Mapped[int] = mapped_column(Integer, default=1)
    cover_details: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    evaluation_method: Mapped[str] = mapped_column(String(10), default="l1")
    tech_weight: Mapped[int | None] = mapped_column(Integer)
    fin_weight: Mapped[int | None] = mapped_column(Integer)
    min_tech_score: Mapped[int | None] = mapped_column(Integer)
    reverse_auction: Mapped[bool] = mapped_column(Boolean, default=False)

    estimated_value: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    tender_fee: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal(0))
    tender_fee_exempt_allowed: Mapped[bool] = mapped_column(Boolean, default=True)
    emd_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal(0))
    emd_type: Mapped[str] = mapped_column(String(12), default="fixed")
    emd_percentage: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    emd_exempt_allowed: Mapped[bool] = mapped_column(Boolean, default=True)
    bid_securing_declaration: Mapped[bool] = mapped_column(Boolean, default=False)
    performance_security_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    bid_validity_days: Mapped[int | None] = mapped_column(Integer)
    period_of_work_days: Mapped[int | None] = mapped_column(Integer)

    mse_preference: Mapped[bool] = mapped_column(Boolean, default=False)
    mii_class_required: Mapped[str] = mapped_column(String(10), default="none")
    startup_relaxation: Mapped[bool] = mapped_column(Boolean, default=False)
    min_turnover_cr: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    min_experience_years: Mapped[int | None] = mapped_column(Integer)
    similar_work_value_cr: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    eligibility: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)

    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    doc_download_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    doc_download_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    clarification_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    clarification_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bid_submission_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bid_submission_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bid_opening_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    prebid_meeting_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    prebid_meeting_place: Mapped[str | None] = mapped_column(String(300))
    bid_opening_place: Mapped[str | None] = mapped_column(String(300))

    contact_name: Mapped[str | None] = mapped_column(String(120))
    contact_email: Mapped[str | None] = mapped_column(String(200))
    contact_phone: Mapped[str | None] = mapped_column(String(40))

    tags: Mapped[list[str]] = mapped_column(ARRAY(String(40)), default=list)
    tags_text: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    financial_opened: Mapped[bool] = mapped_column(Boolean, default=False)
    cancel_reason: Mapped[str | None] = mapped_column(Text)

    awarded_bid_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    awarded_vendor_org_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    awarded_vendor_org_name: Mapped[str | None] = mapped_column(String(200))
    award_amount: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))
    awarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    award_remarks: Mapped[str | None] = mapped_column(Text)

    views: Mapped[int] = mapped_column(Integer, default=0)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    # Where the record came from: "manual" (created here) or "import" (CSV import of a tender published elsewhere).
    source: Mapped[str] = mapped_column(String(20), default="manual", server_default="manual", index=True)
    source_portal: Mapped[str | None] = mapped_column(String(60))
    source_url: Mapped[str | None] = mapped_column(String(500))
    import_batch_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_by_name: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    version: Mapped[int] = mapped_column(Integer, default=1)

    search_vector: Mapped[Any] = mapped_column(TSVECTOR, Computed(SEARCH_VECTOR_SQL, persisted=True))

    boq: Mapped[list[BoqItem]] = relationship(
        back_populates="tender", cascade="all, delete-orphan", order_by="BoqItem.line_no", lazy="raise"
    )
    documents: Mapped[list[TenderDocument]] = relationship(
        back_populates="tender", cascade="all, delete-orphan", lazy="raise"
    )
    corrigenda: Mapped[list[Corrigendum]] = relationship(
        back_populates="tender", cascade="all, delete-orphan", order_by="Corrigendum.number", lazy="raise"
    )

    __table_args__ = (
        Index("ix_tenders_search_vector", "search_vector", postgresql_using="gin"),
        Index("ix_tenders_title_trgm", "title", postgresql_using="gin", postgresql_ops={"title": "gin_trgm_ops"}),
        Index(
            "ix_tenders_reference_trgm",
            "reference_no",
            postgresql_using="gin",
            postgresql_ops={"reference_no": "gin_trgm_ops"},
        ),
        Index("ix_tenders_status_end", "status", "bid_submission_end"),
    )

    def set_tags(self, tags: list[str]) -> None:
        self.tags = tags
        self.tags_text = " ".join(tags)


class BoqItem(Base):
    __tablename__ = "boq_items"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    tender_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tender.tenders.id", ondelete="CASCADE"), index=True)
    line_no: Mapped[int] = mapped_column(Integer)
    item_code: Mapped[str | None] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(500))
    unit: Mapped[str] = mapped_column(String(30), default="Nos")
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3), default=Decimal(1))
    estimated_rate: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal(0))
    gst_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal(18))

    tender: Mapped[Tender] = relationship(back_populates="boq", lazy="raise")


class TenderDocument(Base):
    __tablename__ = "tender_documents"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    tender_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tender.tenders.id", ondelete="CASCADE"), index=True)
    document_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    kind: Mapped[str] = mapped_column(String(20), default="other")
    title: Mapped[str] = mapped_column(String(200), default="")
    filename: Mapped[str] = mapped_column(String(255), default="")
    size: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    tender: Mapped[Tender] = relationship(back_populates="documents", lazy="raise")


class Corrigendum(Base):
    __tablename__ = "corrigenda"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    tender_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tender.tenders.id", ondelete="CASCADE"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    summary: Mapped[str] = mapped_column(Text)
    changes: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    issued_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    issued_by_name: Mapped[str | None] = mapped_column(String(120))

    tender: Mapped[Tender] = relationship(back_populates="corrigenda", lazy="raise")


class Clarification(Base):
    __tablename__ = "clarifications"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    tender_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tender.tenders.id", ondelete="CASCADE"), index=True)
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str | None] = mapped_column(Text)
    asked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    asked_by_org_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    asked_by_org_name: Mapped[str | None] = mapped_column(String(200))
    asked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    answered_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_public: Mapped[bool] = mapped_column(Boolean, default=False)


class Bid(Base):
    __tablename__ = "bids"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    tender_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tender.tenders.id", ondelete="CASCADE"), index=True)
    vendor_org_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    vendor_org_name: Mapped[str] = mapped_column(String(200), default="")
    vendor_msme: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True)
    technical: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    financial: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    emd: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    declarations: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    documents: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    quoted_amount: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))
    total_amount: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))

    qualified: Mapped[bool | None] = mapped_column(Boolean)
    tech_score: Mapped[Decimal | None] = mapped_column(Numeric(6, 2))
    fin_score: Mapped[Decimal | None] = mapped_column(Numeric(6, 2))
    total_score: Mapped[Decimal | None] = mapped_column(Numeric(6, 2))
    rank: Mapped[int | None] = mapped_column(Integer)
    criteria_scores: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    eval_remarks: Mapped[str | None] = mapped_column(Text)
    evaluated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    evaluated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    mse_preference_eligible: Mapped[bool] = mapped_column(Boolean, default=False)

    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    version: Mapped[int] = mapped_column(Integer, default=1)

    tender: Mapped[Tender] = relationship(lazy="raise")

    __table_args__ = (UniqueConstraint("tender_id", "vendor_org_id", name="uq_bids_tender_vendor"),)


class Watch(Base):
    __tablename__ = "watches"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    tender_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tender.tenders.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SavedSearch(Base):
    __tablename__ = "saved_searches"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    name: Mapped[str] = mapped_column(String(120))
    filters: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    alert_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    alert_frequency: Mapped[str] = mapped_column(String(10), default="instant")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_alerted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ImportBatch(Base):
    """One CSV import: who ran it, how, and what it changed (the rows themselves live in `tenders`)."""

    __tablename__ = "import_batches"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    filename: Mapped[str] = mapped_column(String(255))
    mode: Mapped[str] = mapped_column(String(20))  # listing | draft
    source_portal: Mapped[str | None] = mapped_column(String(60))
    org_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_by_name: Mapped[str | None] = mapped_column(String(120))
    total_rows: Mapped[int] = mapped_column(Integer, default=0)
    created_count: Mapped[int] = mapped_column(Integer, default=0)
    updated_count: Mapped[int] = mapped_column(Integer, default=0)
    skipped_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
