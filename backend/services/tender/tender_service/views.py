"""Turning rows into API shapes, plus the visibility rules shared by the routers."""

from __future__ import annotations

import math
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.reference import DOMAIN_BY_KEY, STATE_BY_CODE
from tenderhub_common.security import Principal

from . import schemas
from .enums import ACTIVE_BID_STATUSES, BUYER_VISIBLE_BID_STATUSES
from .models import Bid, Clarification, Tender, Watch

# Tender statuses after the bidding window closed: buyers may then see bids.
POST_DEADLINE_STATUSES = ("closed", "under_evaluation", "awarded")


def now() -> datetime:
    return datetime.now(UTC)


def num(value: Decimal | float | int | None) -> float | None:
    return None if value is None else float(value)


def days_left(tender: Tender, at: datetime | None = None) -> int | None:
    if tender.status != "published" or tender.bid_submission_end is None:
        return None
    seconds = (tender.bid_submission_end - (at or now())).total_seconds()
    return max(0, math.ceil(seconds / 86400))


def owns(principal: Principal, tender: Tender) -> bool:
    """The caller's organisation is the buyer, or the caller may manage every organisation's tenders."""
    return principal.has("tender.manage_all") or (
        principal.org_id is not None and principal.org_id == tender.buyer_org_id
    )


def can_view(principal: Principal, tender: Tender) -> bool:
    if tender.status != "draft":
        return True
    return owns(principal, tender) and principal.has_any("tender.create", "tender.manage_all")


def deadline_passed(tender: Tender, at: datetime | None = None) -> bool:
    if tender.status in POST_DEADLINE_STATUSES:
        return True
    return (
        tender.status == "published"
        and tender.bid_submission_end is not None
        and (tender.bid_submission_end <= (at or now()))
    )


def card(tender: Tender, *, watched: bool = False, bid_count: int = 0) -> schemas.TenderCard:
    state = STATE_BY_CODE.get(tender.state_code or "")
    domain = DOMAIN_BY_KEY.get(tender.domain_key or "")
    return schemas.TenderCard(
        id=tender.id,
        reference_no=tender.reference_no,
        title=tender.title,
        summary=tender.summary or "",
        buyer_org_id=tender.buyer_org_id,
        buyer_org_name=tender.buyer_org_name or "",
        state_code=tender.state_code,
        state_name=state.name if state else None,
        district=tender.district,
        domain_key=tender.domain_key,
        domain_name=domain.name if domain else None,
        category=tender.category,
        procurement_category=tender.procurement_category,
        tender_type=tender.tender_type,
        estimated_value=num(tender.estimated_value),
        emd_amount=float(tender.emd_amount or 0),
        emd_exempt_allowed=tender.emd_exempt_allowed,
        published_at=tender.published_at,
        bid_submission_end=tender.bid_submission_end,
        status=tender.status,  # type: ignore[arg-type]
        days_left=days_left(tender),
        is_watched=watched,
        tags=list(tender.tags or []),
        bid_count=bid_count,
        is_demo=tender.is_demo,
        source=tender.source or "manual",
        source_portal=tender.source_portal,
        source_url=tender.source_url,
    )


async def bid_counts(session: AsyncSession, tender_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, int]:
    ids = list(tender_ids)
    if not ids:
        return {}
    rows = await session.execute(
        select(Bid.tender_id, func.count())
        .where(Bid.tender_id.in_(ids), Bid.status.in_(ACTIVE_BID_STATUSES))
        .group_by(Bid.tender_id)
    )
    return {tid: count for tid, count in rows.all()}


async def watched_ids(session: AsyncSession, user_id: uuid.UUID, tender_ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    ids = list(tender_ids)
    if not ids:
        return set()
    rows = await session.scalars(select(Watch.tender_id).where(Watch.user_id == user_id, Watch.tender_id.in_(ids)))
    return set(rows.all())


async def cards(session: AsyncSession, tenders: list[Tender], principal: Principal | None) -> list[schemas.TenderCard]:
    ids = [t.id for t in tenders]
    counts = await bid_counts(session, ids)
    watched = await watched_ids(session, principal.user_id, ids) if principal else set()
    return [card(t, watched=t.id in watched, bid_count=counts.get(t.id, 0)) for t in tenders]


def detail_query() -> Select[Tender]:
    return select(Tender).options(
        selectinload(Tender.boq), selectinload(Tender.documents), selectinload(Tender.corrigenda)
    )


async def load_tender(session: AsyncSession, tender_id: uuid.UUID, *, for_update: bool = False) -> Tender:
    query = detail_query().where(Tender.id == tender_id).execution_options(populate_existing=True)
    if for_update:
        query = query.with_for_update(of=Tender)
    tender = (await session.scalars(query)).first()
    if tender is None:
        raise not_found("Tender")
    return tender


async def load_visible_tender(session: AsyncSession, tender_id: uuid.UUID, principal: Principal) -> Tender:
    tender = await load_tender(session, tender_id)
    if not can_view(principal, tender):
        raise not_found("Tender")
    return tender


def boq_lines(tender: Tender) -> list[schemas.BoqLine]:
    return [
        schemas.BoqLine(
            line_no=item.line_no,
            item_code=item.item_code,
            description=item.description,
            unit=item.unit,
            quantity=float(item.quantity),
            estimated_rate=float(item.estimated_rate),
            gst_pct=float(item.gst_pct),
            amount=round(float(item.quantity) * float(item.estimated_rate), 2),
        )
        for item in tender.boq
    ]


async def detail(
    session: AsyncSession,
    tender: Tender,
    principal: Principal | None,
    *,
    viewer: schemas.Viewer | None = None,
) -> schemas.TenderDetail:
    bids = (await bid_counts(session, [tender.id])).get(tender.id, 0)
    clarifications = await session.scalar(
        select(func.count()).select_from(Clarification).where(Clarification.tender_id == tender.id)
    )
    watchers = await session.scalar(select(func.count()).select_from(Watch).where(Watch.tender_id == tender.id))
    base = card(tender, watched=bool(viewer and viewer.is_watched), bid_count=bids)
    award = None
    if tender.awarded_bid_id:
        award = schemas.AwardOut(
            bid_id=tender.awarded_bid_id,
            vendor_org_id=tender.awarded_vendor_org_id,
            vendor_org_name=tender.awarded_vendor_org_name,
            amount=num(tender.award_amount),
            awarded_at=tender.awarded_at,
            remarks=tender.award_remarks,
        )
    return schemas.TenderDetail(
        **base.model_dump(),
        description=tender.description or "",
        department=tender.department,
        inviting_authority_name=tender.inviting_authority_name,
        inviting_authority_address=tender.inviting_authority_address,
        city=tender.city,
        pincode=tender.pincode,
        form_of_contract=tender.form_of_contract,
        covers=tender.covers,
        cover_details=list(tender.cover_details or []),
        evaluation_method=tender.evaluation_method,
        tech_weight=tender.tech_weight,
        fin_weight=tender.fin_weight,
        min_tech_score=tender.min_tech_score,
        reverse_auction=tender.reverse_auction,
        currency=tender.currency,
        tender_fee=float(tender.tender_fee or 0),
        tender_fee_exempt_allowed=tender.tender_fee_exempt_allowed,
        emd_type=tender.emd_type,
        emd_percentage=num(tender.emd_percentage),
        bid_securing_declaration=tender.bid_securing_declaration,
        performance_security_pct=num(tender.performance_security_pct),
        bid_validity_days=tender.bid_validity_days,
        period_of_work_days=tender.period_of_work_days,
        mse_preference=tender.mse_preference,
        mii_class_required=tender.mii_class_required,
        startup_relaxation=tender.startup_relaxation,
        min_turnover_cr=num(tender.min_turnover_cr),
        min_experience_years=tender.min_experience_years,
        similar_work_value_cr=num(tender.similar_work_value_cr),
        eligibility=list(tender.eligibility or []),
        doc_download_start=tender.doc_download_start,
        doc_download_end=tender.doc_download_end,
        clarification_start=tender.clarification_start,
        clarification_end=tender.clarification_end,
        bid_submission_start=tender.bid_submission_start,
        bid_opening_at=tender.bid_opening_at,
        prebid_meeting_at=tender.prebid_meeting_at,
        prebid_meeting_place=tender.prebid_meeting_place,
        bid_opening_place=tender.bid_opening_place,
        contact_name=tender.contact_name,
        contact_email=tender.contact_email,
        contact_phone=tender.contact_phone,
        boq=boq_lines(tender),
        documents=[
            schemas.DocumentRef(
                document_id=d.document_id,
                kind=d.kind,  # type: ignore[arg-type]
                title=d.title,
                filename=d.filename,
                size=d.size,  # type: ignore[arg-type]
            )
            for d in tender.documents
        ],
        corrigenda=[
            schemas.CorrigendumOut(
                id=c.id,
                number=c.number,
                summary=c.summary,
                changes=[schemas.CorrigendumChange(**change) for change in c.changes or []],
                issued_at=c.issued_at,
                issued_by_name=c.issued_by_name,
            )
            for c in tender.corrigenda
        ],
        award=award,
        counts=schemas.Counts(
            bids=bids, clarifications=clarifications or 0, watchers=watchers or 0, views=tender.views or 0
        ),
        viewer=viewer,
        cancel_reason=tender.cancel_reason,
        financial_opened=tender.financial_opened,
        created_by=tender.created_by,
        created_by_name=tender.created_by_name,
        created_at=tender.created_at,
        updated_at=tender.updated_at,
        version=tender.version,
    )


async def viewer_context(
    session: AsyncSession, tender: Tender, principal: Principal, *, bidding_allowed: bool
) -> schemas.Viewer:
    watched = await session.scalar(
        select(func.count()).select_from(Watch).where(Watch.user_id == principal.user_id, Watch.tender_id == tender.id)
    )
    my_bid = None
    if principal.org_id is not None:
        bid = (
            await session.execute(
                select(Bid.id, Bid.status).where(Bid.tender_id == tender.id, Bid.vendor_org_id == principal.org_id)
            )
        ).first()
        if bid:
            my_bid = schemas.MyBid(id=bid.id, status=bid.status)
    owner = owns(principal, tender)
    open_for_bids = (
        tender.status == "published" and tender.bid_submission_end is not None and tender.bid_submission_end > now()
    )
    # An imported listing has no buyer on this platform: bids go to the original portal (source_url).
    external = tender.buyer_org_id is None
    return schemas.Viewer(
        is_watched=bool(watched),
        my_bid=my_bid,
        can_edit=tender.status == "draft" and owner and principal.has_any("tender.create", "tender.manage_all"),
        can_publish=tender.status == "draft" and owner and principal.has("tender.publish"),
        can_bid=(
            open_for_bids
            and not external
            and bidding_allowed
            and principal.has("bid.submit")
            and principal.org_id is not None
            and principal.org_id != tender.buyer_org_id
        ),
        can_evaluate=(
            owner and principal.has_any("bid.evaluate", "bid.award") and tender.status in ("closed", "under_evaluation")
        ),
    )


# ---------- bids ----------


def evaluation_out(bid: Bid) -> schemas.BidEvaluationOut | None:
    if bid.qualified is None and bid.rank is None and bid.tech_score is None:
        return None
    return schemas.BidEvaluationOut(
        qualified=bid.qualified,
        tech_score=num(bid.tech_score),
        fin_score=num(bid.fin_score),
        total_score=num(bid.total_score),
        rank=bid.rank,
        remarks=bid.eval_remarks,
        mse_preference_eligible=bid.mse_preference_eligible,
    )


def bid_summary(bid: Bid, tender: Tender) -> schemas.BidSummary:
    return schemas.BidSummary(
        id=bid.id,
        tender_id=tender.id,
        tender_reference_no=tender.reference_no,
        tender_title=tender.title,
        buyer_org_name=tender.buyer_org_name or "",
        state_code=tender.state_code,
        bid_submission_end=tender.bid_submission_end,
        status=bid.status,  # type: ignore[arg-type]
        quoted_amount=num(bid.quoted_amount),
        total_amount=num(bid.total_amount),
        submitted_at=bid.submitted_at,
        rank=bid.rank,
    )


def bid_role(principal: Principal, bid: Bid, tender: Tender) -> str | None:
    """'vendor' (own bid), 'buyer' (received, after deadline), 'auditor' (view_all, after deadline) or None."""
    if (
        principal.org_id is not None
        and principal.org_id == bid.vendor_org_id
        and principal.has_any("bid.view_own", "bid.submit")
    ):
        return "vendor"
    if bid.status not in BUYER_VISIBLE_BID_STATUSES or not deadline_passed(tender):
        return None
    if (
        principal.org_id is not None
        and principal.org_id == tender.buyer_org_id
        and principal.has_any("bid.view_received", "bid.evaluate", "bid.award")
    ):
        return "buyer"
    if principal.has("bid.view_all"):
        return "auditor"
    return None


def financial_visible(role: str, tender: Tender, bid: Bid) -> bool:
    if role == "vendor":
        return True
    return tender.financial_opened and bid.status in ("technically_qualified", "awarded", "not_awarded")


def bid_detail(bid: Bid, tender: Tender, role: str, *, bid_count: int = 0) -> schemas.BidDetail:
    show_eval = role != "vendor" or tender.status == "awarded" or tender.financial_opened
    return schemas.BidDetail(
        id=bid.id,
        tender=card(tender, bid_count=bid_count),
        vendor_org_id=bid.vendor_org_id,
        vendor_org_name=bid.vendor_org_name,
        status=bid.status,  # type: ignore[arg-type]
        technical=dict(bid.technical or {}),
        financial=dict(bid.financial or {}) if financial_visible(role, tender, bid) else None,
        emd=dict(bid.emd or {}),
        declarations=dict(bid.declarations or {}),
        documents=list(bid.documents or []),
        evaluation=evaluation_out(bid) if show_eval else None,
        submitted_at=bid.submitted_at,
        version=bid.version,
    )


def bid_for_evaluation(bid: Bid, tender: Tender, role: str) -> schemas.BidForEvaluation:
    summary = bid_summary(bid, tender)
    show_money = financial_visible(role, tender, bid)
    data: dict[str, Any] = summary.model_dump()
    if not show_money:
        data["quoted_amount"] = None
        data["total_amount"] = None
        data["rank"] = None
    return schemas.BidForEvaluation(
        **data,
        vendor_org_id=bid.vendor_org_id,
        vendor_org_name=bid.vendor_org_name,
        vendor_msme=bid.vendor_msme,
        technical=dict(bid.technical or {}),
        emd=dict(bid.emd or {}),
        declarations=dict(bid.declarations or {}),
        documents=list(bid.documents or []),
        evaluation=evaluation_out(bid),
        financial=dict(bid.financial or {}) if show_money else None,
        mse_preference_eligible=bid.mse_preference_eligible,
    )


def require_bid_access(principal: Principal, bid: Bid, tender: Tender) -> str:
    role = bid_role(principal, bid, tender)
    if role is None:
        raise not_found("Bid")
    return role


def ensure(condition: bool, message: str, code: str = "conflict", status: int = 409) -> None:
    if not condition:
        raise AppError(status, code, message)
