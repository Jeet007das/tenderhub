"""Bids: preparation, submission, withdrawal, evaluation, financial opening and award."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, forbidden, not_found
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import Principal

from .. import schemas
from ..deps import access, audit, emit
from ..enums import BUYER_VISIBLE_BID_STATUSES
from ..models import Bid, Tender
from ..rules import compute_financial, money, rank_bids, submit_checks
from ..views import (
    bid_counts,
    bid_detail,
    bid_for_evaluation,
    bid_summary,
    deadline_passed,
    load_tender,
    load_visible_tender,
    now,
    owns,
    require_bid_access,
)

router = APIRouter(tags=["bids"])


async def _load_bid(session: DbSession, bid_id: uuid.UUID, *, for_update: bool = False) -> Bid:
    query = select(Bid).where(Bid.id == bid_id).execution_options(populate_existing=True)
    if for_update:
        query = query.with_for_update()
    bid = (await session.scalars(query)).first()
    if bid is None:
        raise not_found("Bid")
    return bid


def _bidding_open(tender: Tender) -> bool:
    return tender.status == "published" and tender.bid_submission_end is not None and tender.bid_submission_end > now()


def _require_own(principal: Principal, bid: Bid) -> None:
    if principal.org_id is None or principal.org_id != bid.vendor_org_id:
        raise not_found("Bid")


def _bid_event(bid: Bid, tender: Tender) -> dict[str, object]:
    return {
        "bid_id": str(bid.id),
        "tender_id": str(tender.id),
        "vendor_org_id": str(bid.vendor_org_id),
        "buyer_org_id": str(tender.buyer_org_id) if tender.buyer_org_id else None,
    }


async def _detail(session: DbSession, bid: Bid, tender: Tender, role: str) -> schemas.BidDetail:
    count = (await bid_counts(session, [tender.id])).get(tender.id, 0)
    return bid_detail(bid, tender, role, bid_count=count)


@router.post("/tenders/{tender_id}/bids", response_model=schemas.BidDetail)
async def start_bid(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("bid.submit", feature="bidding"))],
) -> schemas.BidDetail:
    tender = await load_visible_tender(session, tender_id, principal)
    if tender.buyer_org_id is None:
        where = f" on {tender.source_portal}" if tender.source_portal else " on the original portal"
        raise AppError(409, "external_tender", f"This tender is listed from another portal: submit your bid{where}.")
    if principal.org_id is None or principal.org_id == tender.buyer_org_id:
        raise forbidden("Bids come from a vendor organisation other than the buyer.")
    existing = (
        await session.scalars(select(Bid).where(Bid.tender_id == tender_id, Bid.vendor_org_id == principal.org_id))
    ).first()
    if existing is not None and existing.status != "withdrawn":
        return await _detail(session, existing, tender, "vendor")
    if not _bidding_open(tender):
        raise AppError(409, "conflict", "This tender isn't accepting bids.")
    if existing is not None:
        bid = existing
        bid.status = "draft"
        bid.submitted_at = None
        bid.version += 1
    else:
        bid = Bid(
            tender_id=tender_id,
            vendor_org_id=principal.org_id,
            vendor_org_name=principal.org_name or "",
            status="draft",
            created_by=principal.user_id,
            technical={
                "compliance": [
                    {"criterion_id": c.get("id"), "complies": False, "remarks": None} for c in tender.eligibility or []
                ],
                "similar_works": [],
            },
            financial={
                "items": [{"line_no": item.line_no, "rate": None, "amount": None} for item in tender.boq],
                "quoted_amount": None,
                "gst_amount": None,
                "total_amount": None,
            },
            emd={"mode": None, "amount": float(tender.emd_amount or 0)},
            declarations={"no_blacklisting": False, "accept_terms": False, "mii_class": None},
            documents=[],
        )
        session.add(bid)
    await session.commit()
    bid = await _load_bid(session, bid.id)
    await audit(request, principal, "bid.started", "bid", bid.id, f"Started a bid on {tender.reference_no}")
    return await _detail(session, bid, tender, "vendor")


@router.get("/bids/mine", response_model=Page[schemas.BidSummary])
async def my_bids(
    session: DbSession,
    paging: Pagination,
    principal: Annotated[Principal, Depends(access("bid.view_own"))],
    status: str | None = None,
) -> Page[schemas.BidSummary]:
    if principal.org_id is None:
        return Page[schemas.BidSummary](items=[], total=0, page=paging.page, page_size=paging.page_size)
    conds = [Bid.vendor_org_id == principal.org_id]
    statuses = [s for s in (status or "").split(",") if s]
    if statuses:
        conds.append(Bid.status.in_(statuses))
    total = await session.scalar(select(func.count()).select_from(Bid).where(*conds)) or 0
    rows = (
        await session.scalars(
            select(Bid)
            .options(selectinload(Bid.tender))
            .where(*conds)
            .order_by(Bid.updated_at.desc(), Bid.id)
            .offset(paging.offset)
            .limit(paging.page_size)
        )
    ).all()
    return Page[schemas.BidSummary](
        items=[bid_summary(b, b.tender) for b in rows], total=total, page=paging.page, page_size=paging.page_size
    )


@router.get("/bids/{bid_id}", response_model=schemas.BidDetail)
async def get_bid(
    session: DbSession,
    bid_id: uuid.UUID,
    principal: Annotated[
        Principal, Depends(access("bid.view_own", "bid.view_received", "bid.view_all", "bid.submit", any_of=True))
    ],
) -> schemas.BidDetail:
    bid = await _load_bid(session, bid_id)
    tender = await load_tender(session, bid.tender_id)
    role = require_bid_access(principal, bid, tender)
    return await _detail(session, bid, tender, role)


@router.patch("/bids/{bid_id}", response_model=schemas.BidDetail)
async def update_bid(
    request: Request,
    session: DbSession,
    bid_id: uuid.UUID,
    payload: schemas.BidPatch,
    principal: Annotated[Principal, Depends(access("bid.submit", feature="bidding"))],
) -> schemas.BidDetail:
    bid = await _load_bid(session, bid_id, for_update=True)
    _require_own(principal, bid)
    tender = await load_tender(session, bid.tender_id)
    if bid.status != "draft":
        raise AppError(409, "conflict", "Only draft bids can be edited.")
    if not _bidding_open(tender):
        raise AppError(409, "conflict", "The bid deadline has passed.")
    if payload.technical is not None:
        bid.technical = payload.technical.model_dump(mode="json")
    if payload.financial is not None:
        bid.financial = compute_financial(bid, tender, payload.financial)
    if payload.emd is not None:
        bid.emd = payload.emd.model_dump(mode="json")
    if payload.declarations is not None:
        bid.declarations = payload.declarations.model_dump(mode="json")
        bid.vendor_msme = bool(payload.declarations.udyam_number)
    if payload.documents is not None:
        bid.documents = [d.model_dump(mode="json") for d in payload.documents]
    bid.version += 1
    await session.commit()
    bid = await _load_bid(session, bid_id)
    return await _detail(session, bid, tender, "vendor")


@router.post("/bids/{bid_id}/submit", response_model=schemas.BidDetail)
async def submit_bid(
    request: Request,
    session: DbSession,
    bid_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("bid.submit", feature="bidding"))],
) -> schemas.BidDetail:
    bid = await _load_bid(session, bid_id, for_update=True)
    _require_own(principal, bid)
    tender = await load_tender(session, bid.tender_id)
    if bid.status != "draft":
        raise AppError(409, "conflict", "This bid was already submitted.")
    if not _bidding_open(tender):
        raise AppError(409, "conflict", "The bid deadline has passed.")
    problems = submit_checks(bid, tender)
    if problems:
        raise AppError(422, "bid_validation", "The bid isn't complete yet.", problems)
    bid.status = "submitted"
    bid.submitted_at = now()
    bid.submitted_by = principal.user_id
    bid.version += 1
    await session.commit()
    bid = await _load_bid(session, bid_id)
    await emit(
        request,
        "bid.submitted",
        _bid_event(bid, tender)
        | {
            "reference_no": tender.reference_no,
            "title": tender.title,
            "vendor_org_name": bid.vendor_org_name,
            "submitted_by": str(principal.user_id),
        },
        principal,
    )
    await audit(request, principal, "bid.submitted", "bid", bid.id, f"Submitted a bid on {tender.reference_no}")
    return await _detail(session, bid, tender, "vendor")


@router.post("/bids/{bid_id}/withdraw", response_model=schemas.BidDetail)
async def withdraw_bid(
    request: Request,
    session: DbSession,
    bid_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("bid.submit", feature="bidding"))],
) -> schemas.BidDetail:
    bid = await _load_bid(session, bid_id, for_update=True)
    _require_own(principal, bid)
    tender = await load_tender(session, bid.tender_id)
    if bid.status not in ("draft", "submitted"):
        raise AppError(409, "conflict", "This bid can no longer be withdrawn.")
    if not _bidding_open(tender):
        raise AppError(409, "conflict", "Bids can't be withdrawn after the deadline.")
    bid.status = "withdrawn"
    bid.version += 1
    await session.commit()
    bid = await _load_bid(session, bid_id)
    await emit(request, "bid.withdrawn", _bid_event(bid, tender), principal)
    await audit(request, principal, "bid.withdrawn", "bid", bid.id, f"Withdrew a bid on {tender.reference_no}")
    return await _detail(session, bid, tender, "vendor")


# ---------- buyer side ----------


def _buyer_role(principal: Principal, tender: Tender) -> str:
    if owns(principal, tender) and principal.has_any("bid.view_received", "bid.evaluate", "bid.award"):
        return "buyer"
    if principal.has("bid.view_all"):
        return "auditor"
    raise forbidden("Only the buying organisation can see bids on this tender.")


async def _received(session: DbSession, tender_id: uuid.UUID, *, for_update: bool = False) -> list[Bid]:
    query = (
        select(Bid)
        .where(Bid.tender_id == tender_id, Bid.status.in_(BUYER_VISIBLE_BID_STATUSES))
        .order_by(Bid.rank.asc().nulls_last(), Bid.submitted_at)
        .execution_options(populate_existing=True)
    )
    if for_update:
        query = query.with_for_update()
    return list((await session.scalars(query)).all())


@router.get("/tenders/{tender_id}/bids", response_model=list[schemas.BidForEvaluation])
async def tender_bids(
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[
        Principal, Depends(access("bid.view_received", "bid.view_all", "bid.evaluate", "bid.award", any_of=True))
    ],
) -> list[schemas.BidForEvaluation]:
    tender = await load_visible_tender(session, tender_id, principal)
    role = _buyer_role(principal, tender)
    if not deadline_passed(tender):
        raise AppError(409, "bids_sealed", "Bids stay sealed until the submission deadline passes.")
    return [bid_for_evaluation(b, tender, role) for b in await _received(session, tender_id)]


@router.post("/tenders/{tender_id}/open-technical", response_model=schemas.TenderDetail)
async def open_technical(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("bid.evaluate", "bid.award", any_of=True))],
) -> schemas.TenderDetail:
    from .tenders import _detail_for

    tender = await load_tender(session, tender_id, for_update=True)
    if not owns(principal, tender):
        raise forbidden("Only the buying organisation can open bids.")
    if tender.status == "published" and deadline_passed(tender):
        tender.status = "closed"
    if tender.status != "closed":
        raise AppError(409, "conflict", "Technical bids open only after bidding has closed.")
    tender.status = "under_evaluation"
    tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    await emit(request, "tender.updated", {"tender_id": str(tender.id)}, principal)
    await audit(
        request,
        principal,
        "tender.technical_opened",
        "tender",
        tender.id,
        f"Opened technical bids on {tender.reference_no}",
    )
    return await _detail_for(request, session, tender, principal)


@router.post("/bids/{bid_id}/evaluate", response_model=schemas.BidForEvaluation)
async def evaluate_bid(
    request: Request,
    session: DbSession,
    bid_id: uuid.UUID,
    payload: schemas.EvaluateIn,
    principal: Annotated[Principal, Depends(access("bid.evaluate", feature="evaluation"))],
) -> schemas.BidForEvaluation:
    bid = await _load_bid(session, bid_id, for_update=True)
    tender = await load_tender(session, bid.tender_id)
    if not owns(principal, tender):
        raise not_found("Bid")
    if tender.status != "under_evaluation" or tender.financial_opened:
        raise AppError(409, "conflict", "Technical evaluation is open only before financial bids are opened.")
    if bid.status not in ("submitted", "technically_qualified", "disqualified"):
        raise AppError(409, "conflict", "This bid can't be evaluated.")
    if tender.evaluation_method == "qcbs" and payload.qualified and payload.tech_score is None:
        raise AppError(422, "validation_error", "QCBS needs a technical score for qualified bids.")
    bid.qualified = payload.qualified
    bid.status = "technically_qualified" if payload.qualified else "disqualified"
    bid.tech_score = money(payload.tech_score)
    bid.criteria_scores = [c.model_dump() for c in payload.criteria_scores or []]
    bid.eval_remarks = payload.remarks
    bid.evaluated_by = principal.user_id
    bid.evaluated_at = now()
    bid.version += 1
    await session.commit()
    bid = await _load_bid(session, bid_id)
    await emit(
        request,
        "bid.evaluated",
        {
            "bid_id": str(bid.id),
            "tender_id": str(tender.id),
            "vendor_org_id": str(bid.vendor_org_id),
            "qualified": bid.qualified,
        },
        principal,
    )
    await audit(
        request,
        principal,
        "bid.evaluated",
        "bid",
        bid.id,
        f"{'Qualified' if payload.qualified else 'Disqualified'} {bid.vendor_org_name} on {tender.reference_no}",
        after={"qualified": payload.qualified, "tech_score": payload.tech_score},
    )
    return bid_for_evaluation(bid, tender, "buyer")


@router.post("/tenders/{tender_id}/open-financial", response_model=list[schemas.BidForEvaluation])
async def open_financial(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("bid.award", feature="evaluation"))],
) -> list[schemas.BidForEvaluation]:
    tender = await load_tender(session, tender_id, for_update=True)
    if not owns(principal, tender):
        raise forbidden("Only the buying organisation can open financial bids.")
    if tender.status != "under_evaluation":
        raise AppError(409, "conflict", "Open technical bids and evaluate them first.")
    if tender.financial_opened:
        raise AppError(409, "conflict", "Financial bids are already open.")
    bids = await _received(session, tender_id, for_update=True)
    pending = [b for b in bids if b.status == "submitted"]
    if pending:
        raise AppError(409, "evaluation_pending", f"{len(pending)} bid(s) still need technical evaluation.")
    if not any(b.status == "technically_qualified" for b in bids):
        raise AppError(409, "conflict", "No technically qualified bids to open.")
    rank_bids(tender, bids)
    tender.financial_opened = True
    tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    await emit(request, "tender.updated", {"tender_id": str(tender.id)}, principal)
    await audit(
        request,
        principal,
        "tender.financial_opened",
        "tender",
        tender.id,
        f"Opened financial bids on {tender.reference_no}",
    )
    return [bid_for_evaluation(b, tender, "buyer") for b in await _received(session, tender_id)]


@router.post("/tenders/{tender_id}/award", response_model=schemas.TenderDetail)
async def award(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    payload: schemas.AwardIn,
    principal: Annotated[Principal, Depends(access("bid.award", feature="evaluation"))],
) -> schemas.TenderDetail:
    from .tenders import _detail_for

    tender = await load_tender(session, tender_id, for_update=True)
    if not owns(principal, tender):
        raise forbidden("Only the buying organisation can award this tender.")
    if tender.status != "under_evaluation" or not tender.financial_opened:
        raise AppError(409, "conflict", "Open the financial bids before awarding.")
    bids = await _received(session, tender_id, for_update=True)
    winner = next((b for b in bids if b.id == payload.bid_id), None)
    if winner is None or winner.status != "technically_qualified":
        raise AppError(422, "validation_error", "Award only a technically qualified bid on this tender.")
    at = now()
    for bid in bids:
        if bid.id == winner.id:
            bid.status = "awarded"
        elif bid.status == "technically_qualified":
            bid.status = "not_awarded"
        bid.version += 1
    tender.status = "awarded"
    tender.awarded_bid_id = winner.id
    tender.awarded_vendor_org_id = winner.vendor_org_id
    tender.awarded_vendor_org_name = winner.vendor_org_name
    tender.award_amount = money(payload.amount)
    tender.awarded_at = at
    tender.award_remarks = payload.remarks
    tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    await emit(
        request,
        "tender.awarded",
        {
            "tender_id": str(tender.id),
            "reference_no": tender.reference_no,
            "title": tender.title,
            "bid_id": str(winner.id),
            "vendor_org_id": str(winner.vendor_org_id),
            "amount": payload.amount,
        },
        principal,
    )
    await emit(request, "tender.updated", {"tender_id": str(tender.id)}, principal)
    await audit(
        request,
        principal,
        "tender.awarded",
        "tender",
        tender.id,
        f"Awarded {tender.reference_no} to {winner.vendor_org_name}",
        after={"bid_id": str(winner.id), "amount": payload.amount},
    )
    return await _detail_for(request, session, tender, principal)
