"""Tender search, CRUD, publishing, corrigenda, cancellation, watchlist and clarifications."""

from __future__ import annotations

import csv
import io
import re
import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, forbidden, not_found
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import Principal

from .. import schemas
from ..deps import access, audit, emit, feature_on, feature_strictly_on
from ..enums import BUYER_VISIBLE_BID_STATUSES
from ..models import Bid, Clarification, Corrigendum, Tender, Watch
from ..rules import apply_corrigendum, apply_input, apply_publish_defaults, publish_checks
from ..search import SearchFilters, matching_ids, run_search, search_filters, text_condition
from ..views import (
    can_view,
    cards,
    detail,
    load_tender,
    load_visible_tender,
    now,
    owns,
    viewer_context,
)

router = APIRouter(tags=["tenders"])
_STOP = {"of", "and", "the", "&", "department", "dept", "company", "society", "for"}


def _fy(day: date) -> str:
    start = day.year if day.month >= 4 else day.year - 1
    return f"{start}-{str(start + 1)[2:]}"


def _abbreviation(org_name: str | None) -> str:
    words = [w for w in re.split(r"[^A-Za-z]+", (org_name or "").split(",")[0]) if w and w.lower() not in _STOP]
    letters = "".join(w[0] for w in words).upper()
    return (letters or "ORG")[:5]


async def _new_reference(session: DbSession, state_code: str | None, org_name: str | None) -> str:
    prefix = f"{state_code or 'IN'}/{_abbreviation(org_name)}/{_fy(now().date())}/"
    count = await session.scalar(select(func.count()).select_from(Tender).where(Tender.reference_no.like(f"{prefix}%")))
    return f"{prefix}{(count or 0) + 1:04d}"


def _event_payload(tender: Tender) -> dict[str, object]:
    return {
        "tender_id": str(tender.id),
        "reference_no": tender.reference_no,
        "title": tender.title,
    }


async def _detail_for(
    request: Request, session: DbSession, tender: Tender, principal: Principal
) -> schemas.TenderDetail:
    viewer = await viewer_context(
        session, tender, principal, bidding_allowed=await feature_on(request, "bidding", principal)
    )
    return await detail(session, tender, principal, viewer=viewer)


def _require_owner(principal: Principal, tender: Tender) -> None:
    if not owns(principal, tender):
        raise forbidden("Only the buying organisation can change this tender.")


# ---------- search ----------


@router.get("/tenders/search", response_model=schemas.SearchResponse)
async def search(
    session: DbSession,
    paging: Pagination,
    principal: Annotated[Principal, Depends(access("tender.view"))],
    filters: Annotated[SearchFilters, Depends(search_filters)],
) -> schemas.SearchResponse:
    return await run_search(session, filters, page=paging.page, page_size=paging.page_size, principal=principal)


@router.get("/tenders/suggest", response_model=list[schemas.Suggestion])
async def suggest(
    session: DbSession,
    _: Annotated[Principal, Depends(access("tender.view"))],
    q: Annotated[str, Query(max_length=100)] = "",
) -> list[schemas.Suggestion]:
    q = q.strip()
    if len(q) < 2:
        return []
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = await session.execute(
        select(Tender.id, Tender.reference_no, Tender.title, Tender.state_code)
        .where(
            Tender.status != "draft",
            (Tender.title.bool_op("%")(q))
            | Tender.reference_no.ilike(f"{escaped}%", escape="\\")
            | Tender.title.ilike(f"%{escaped}%", escape="\\"),
        )
        .order_by(func.similarity(Tender.title, q).desc(), Tender.published_at.desc().nulls_last())
        .limit(8)
    )
    return [
        schemas.Suggestion(id=r.id, reference_no=r.reference_no, title=r.title, state_code=r.state_code) for r in rows
    ]


def _csv_cell(value: object) -> str:
    text = "" if value is None else str(value)
    # Neutralise spreadsheet formulas (CSV injection).
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


@router.get("/tenders/export.csv", response_class=Response)
async def export_csv(
    request: Request,
    session: DbSession,
    principal: Annotated[Principal, Depends(access("tender.export"))],
    filters: Annotated[SearchFilters, Depends(search_filters)],
) -> Response:
    tenders = await matching_ids(session, filters, limit=5000)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "Reference",
            "Title",
            "Buyer",
            "State",
            "District",
            "Domain",
            "Category",
            "Tender category",
            "Tender type",
            "Estimated value (INR)",
            "EMD (INR)",
            "Published",
            "Bid submission end",
            "Status",
        ]
    )
    for t in tenders:
        writer.writerow(
            [
                _csv_cell(v)
                for v in (
                    t.reference_no,
                    t.title,
                    t.buyer_org_name,
                    t.state_code,
                    t.district,
                    t.domain_key,
                    t.category,
                    t.procurement_category,
                    t.tender_type,
                    t.estimated_value,
                    t.emd_amount,
                    t.published_at.isoformat() if t.published_at else "",
                    t.bid_submission_end.isoformat() if t.bid_submission_end else "",
                    t.status,
                )
            ]
        )
    await audit(request, principal, "tender.exported", "tender", "search", f"Exported {len(tenders)} tenders to CSV")
    return Response(
        buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="tenders.csv"'},
    )


@router.get("/tenders/mine", response_model=Page[schemas.TenderCard])
async def my_tenders(
    session: DbSession,
    paging: Pagination,
    principal: Annotated[Principal, Depends(access("tender.create", "bid.view_received", "bid.evaluate", any_of=True))],
    status: str | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
) -> Page[schemas.TenderCard]:
    if principal.org_id is None:
        return Page[schemas.TenderCard](items=[], total=0, page=paging.page, page_size=paging.page_size)
    conds = [Tender.buyer_org_id == principal.org_id]
    statuses = [s for s in (status or "").split(",") if s]
    if statuses:
        conds.append(Tender.status.in_(statuses))
    if q and q.strip():
        conds.append(text_condition(q.strip()))
    total = await session.scalar(select(func.count()).select_from(Tender).where(*conds)) or 0
    tenders = list(
        (
            await session.scalars(
                select(Tender)
                .where(*conds)
                .order_by(Tender.updated_at.desc(), Tender.id)
                .offset(paging.offset)
                .limit(paging.page_size)
            )
        ).all()
    )
    return Page[schemas.TenderCard](
        items=await cards(session, tenders, principal), total=total, page=paging.page, page_size=paging.page_size
    )


@router.get("/tenders/evaluation-queue", response_model=list[schemas.EvaluationQueueItem])
async def evaluation_queue(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("bid.evaluate", "bid.award", any_of=True))],
) -> list[schemas.EvaluationQueueItem]:
    if principal.org_id is None:
        return []
    tenders = list(
        (
            await session.scalars(
                select(Tender)
                .where(
                    Tender.buyer_org_id == principal.org_id,
                    Tender.status.in_(("closed", "under_evaluation")),
                )
                .order_by(Tender.bid_submission_end.desc())
                .limit(200)
            )
        ).all()
    )
    ids = [t.id for t in tenders]
    stats: dict[uuid.UUID, tuple[int, int]] = {}
    if ids:
        rows = await session.execute(
            select(
                Bid.tender_id,
                func.count(),
                func.count().filter(Bid.qualified.is_not(None)),
            )
            .where(Bid.tender_id.in_(ids), Bid.status.in_(BUYER_VISIBLE_BID_STATUSES))
            .group_by(Bid.tender_id)
        )
        stats = {tid: (submitted, evaluated) for tid, submitted, evaluated in rows.all()}
    base = await cards(session, tenders, principal)
    return [
        schemas.EvaluationQueueItem(
            **c.model_dump(),
            submitted_bids=stats.get(t.id, (0, 0))[0],
            evaluated_bids=stats.get(t.id, (0, 0))[1],
            financial_opened=t.financial_opened,
        )
        for c, t in zip(base, tenders, strict=True)
    ]


# ---------- CRUD ----------


@router.post("/tenders", response_model=schemas.TenderDetail, status_code=201)
async def create_tender(
    request: Request,
    session: DbSession,
    payload: schemas.TenderInput,
    principal: Annotated[Principal, Depends(access("tender.create"))],
) -> schemas.TenderDetail:
    if principal.org_id is None or principal.org_type == "vendor":
        raise forbidden("Only buyer organisations can create tenders.")
    tender = Tender(
        reference_no="pending",
        title=payload.title or "Untitled tender",
        buyer_org_id=principal.org_id,
        buyer_org_name=principal.org_name or "",
        created_by=principal.user_id,
        created_by_name=principal.name,
        contact_name=principal.name,
        contact_email=principal.email,
        status="draft",
        cover_details=[],
        eligibility=[],
        tags=[],
        tags_text="",
        boq=[],
        documents=[],
        corrigenda=[],
    )
    apply_input(tender, payload)
    # The wizard sends blank contact fields as null; keep the creator as the contact instead of erasing it (publish
    # needs a contact email).
    tender.contact_name = tender.contact_name or principal.name
    tender.contact_email = tender.contact_email or principal.email
    for attempt in range(3):
        tender.reference_no = await _new_reference(session, tender.state_code, principal.org_name)
        if attempt:
            tender.reference_no += f"-{uuid.uuid4().hex[:4].upper()}"
        session.add(tender)
        try:
            await session.commit()
            break
        except IntegrityError:
            await session.rollback()
            session.expunge(tender)
    else:
        raise AppError(409, "conflict", "Could not allocate a reference number; try again.")
    tender = await load_tender(session, tender.id)
    await audit(request, principal, "tender.created", "tender", tender.id, f"Created draft {tender.reference_no}")
    return await _detail_for(request, session, tender, principal)


@router.get("/tenders/{tender_id}", response_model=schemas.TenderDetail)
async def get_tender(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("tender.view"))],
) -> schemas.TenderDetail:
    tender = await load_visible_tender(session, tender_id, principal)
    if tender.status != "draft":
        await session.execute(update(Tender).where(Tender.id == tender.id).values(views=Tender.views + 1))
        await session.commit()
        tender = await load_tender(session, tender_id)
    return await _detail_for(request, session, tender, principal)


@router.patch("/tenders/{tender_id}", response_model=schemas.TenderDetail)
async def update_tender(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    payload: schemas.TenderInput,
    principal: Annotated[Principal, Depends(access("tender.create"))],
) -> schemas.TenderDetail:
    tender = await load_tender(session, tender_id, for_update=True)
    if not can_view(principal, tender):
        raise not_found("Tender")
    _require_owner(principal, tender)
    if tender.status != "draft":
        raise AppError(409, "conflict", "Published tenders change only through a corrigendum.")
    changed = apply_input(tender, payload)
    if changed:
        tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    if changed:
        await audit(
            request,
            principal,
            "tender.updated",
            "tender",
            tender.id,
            f"Edited draft {tender.reference_no}",
            after={"fields": changed},
        )
    return await _detail_for(request, session, tender, principal)


@router.delete("/tenders/{tender_id}", status_code=204, response_class=Response)
async def delete_tender(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("tender.delete"))],
) -> Response:
    tender = await load_tender(session, tender_id, for_update=True)
    if not can_view(principal, tender):
        raise not_found("Tender")
    _require_owner(principal, tender)
    if tender.status != "draft":
        raise AppError(409, "conflict", "Only drafts can be deleted; cancel a published tender instead.")
    reference = tender.reference_no
    await session.delete(tender)
    await session.commit()
    await audit(request, principal, "tender.deleted", "tender", tender_id, f"Deleted draft {reference}")
    return Response(status_code=204)


@router.post("/tenders/{tender_id}/publish", response_model=schemas.PublishResult)
async def publish(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("tender.publish"))],
) -> schemas.PublishResult:
    tender = await load_tender(session, tender_id, for_update=True)
    if not can_view(principal, tender):
        raise not_found("Tender")
    _require_owner(principal, tender)
    if tender.status != "draft":
        raise AppError(409, "conflict", "This tender is already published.")
    if await feature_strictly_on(request, "separation_of_duties") and tender.created_by == principal.user_id:
        raise AppError(
            403,
            "separation_of_duties",
            "Separation of duties is on: another officer must publish a tender you created.",
        )
    at = now()
    errors, warnings = publish_checks(tender, at=at)
    if errors:
        raise AppError(422, "publish_validation", "The tender isn't ready to publish.", errors)
    apply_publish_defaults(tender, at)
    tender.status = "published"
    tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    await emit(
        request,
        "tender.published",
        _event_payload(tender)
        | {
            "state_code": tender.state_code,
            "domain_key": tender.domain_key,
            "buyer_org_id": str(tender.buyer_org_id) if tender.buyer_org_id else None,
            "estimated_value": float(tender.estimated_value or 0),
            "bid_submission_end": tender.bid_submission_end.isoformat() if tender.bid_submission_end else None,
        },
        principal,
    )
    await audit(request, principal, "tender.published", "tender", tender.id, f"Published {tender.reference_no}")
    return schemas.PublishResult(
        tender=await _detail_for(request, session, tender, principal),
        warnings=[schemas.FieldIssue(**w) for w in warnings],
    )


@router.post("/tenders/{tender_id}/corrigenda", response_model=schemas.TenderDetail)
async def issue_corrigendum(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    payload: schemas.CorrigendumIn,
    principal: Annotated[Principal, Depends(access("tender.publish"))],
) -> schemas.TenderDetail:
    tender = await load_tender(session, tender_id, for_update=True)
    _require_owner(principal, tender)
    if tender.status not in ("published", "closed"):
        raise AppError(409, "conflict", "Corrigenda can be issued only while bidding is open or just closed.")
    changes = apply_corrigendum(tender, payload.changes)
    if tender.status == "closed" and tender.bid_submission_end and tender.bid_submission_end > now():
        tender.status = "published"  # the deadline was extended: bidding reopens
    number = len(tender.corrigenda) + 1
    tender.corrigenda.append(
        Corrigendum(
            number=number,
            summary=payload.summary,
            changes=changes,
            issued_by=principal.user_id,
            issued_by_name=principal.name,
        )
    )
    tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    await emit(
        request,
        "tender.corrigendum_issued",
        _event_payload(tender) | {"corrigendum_no": number, "summary": payload.summary},
        principal,
    )
    await emit(request, "tender.updated", {"tender_id": str(tender.id)}, principal)
    await audit(
        request,
        principal,
        "tender.corrigendum_issued",
        "tender",
        tender.id,
        f"Corrigendum {number} on {tender.reference_no}",
        after={"changes": changes},
    )
    return await _detail_for(request, session, tender, principal)


@router.post("/tenders/{tender_id}/cancel", response_model=schemas.TenderDetail)
async def cancel(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    payload: schemas.CancelIn,
    principal: Annotated[Principal, Depends(access("tender.publish"))],
) -> schemas.TenderDetail:
    tender = await load_tender(session, tender_id, for_update=True)
    _require_owner(principal, tender)
    if tender.status not in ("published", "closed", "under_evaluation"):
        raise AppError(409, "conflict", f"A {tender.status} tender can't be cancelled.")
    before = {"status": tender.status}
    tender.status = "cancelled"
    tender.cancel_reason = payload.reason
    tender.version += 1
    await session.commit()
    tender = await load_tender(session, tender_id)
    await emit(request, "tender.cancelled", _event_payload(tender) | {"reason": payload.reason}, principal)
    await audit(
        request,
        principal,
        "tender.cancelled",
        "tender",
        tender.id,
        f"Cancelled {tender.reference_no}",
        before=before,
        after={"status": "cancelled"},
    )
    return await _detail_for(request, session, tender, principal)


# ---------- watchlist ----------


@router.post("/tenders/{tender_id}/watch", response_model=schemas.WatchOut)
async def watch(
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("tender.view", feature="watchlist"))],
) -> schemas.WatchOut:
    tender = await load_visible_tender(session, tender_id, principal)
    if tender.status == "draft":
        raise AppError(409, "conflict", "Drafts can't be watched.")
    await session.execute(
        pg_insert(Watch).values(user_id=principal.user_id, tender_id=tender_id).on_conflict_do_nothing()
    )
    await session.commit()
    return schemas.WatchOut(is_watched=True)


@router.delete("/tenders/{tender_id}/watch", response_model=schemas.WatchOut)
async def unwatch(
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("tender.view", feature="watchlist"))],
) -> schemas.WatchOut:
    watch_row = await session.get(Watch, (principal.user_id, tender_id))
    if watch_row is not None:
        await session.delete(watch_row)
        await session.commit()
    return schemas.WatchOut(is_watched=False)


@router.get("/watchlist", response_model=Page[schemas.TenderCard])
async def watchlist(
    session: DbSession,
    paging: Pagination,
    principal: Annotated[Principal, Depends(access("tender.view", feature="watchlist"))],
) -> Page[schemas.TenderCard]:
    base = and_(Watch.user_id == principal.user_id, Tender.status != "draft")
    total = await session.scalar(select(func.count()).select_from(Watch).join(Tender).where(base)) or 0
    tenders = list(
        (
            await session.scalars(
                select(Tender)
                .join(Watch, Watch.tender_id == Tender.id)
                .where(base)
                .order_by(Watch.created_at.desc())
                .offset(paging.offset)
                .limit(paging.page_size)
            )
        ).all()
    )
    return Page[schemas.TenderCard](
        items=await cards(session, tenders, principal), total=total, page=paging.page, page_size=paging.page_size
    )


# ---------- clarifications ----------


def _clarification_out(c: Clarification, principal: Principal, *, buyer: bool) -> schemas.ClarificationOut:
    mine = c.asked_by_user_id == principal.user_id or (
        principal.org_id is not None and c.asked_by_org_id == principal.org_id
    )
    if mine:
        label = "Your organisation"
    elif buyer:
        label = c.asked_by_org_name or "A bidder"
    else:
        label = "A bidder"
    return schemas.ClarificationOut(
        id=c.id,
        question=c.question,
        answer=c.answer,
        asked_by_label=label,
        asked_at=c.asked_at,
        answered_at=c.answered_at,
        is_public=c.is_public,
        mine=mine,
    )


@router.get("/tenders/{tender_id}/clarifications", response_model=list[schemas.ClarificationOut])
async def list_clarifications(
    session: DbSession,
    tender_id: uuid.UUID,
    principal: Annotated[Principal, Depends(access("tender.view", feature="clarifications"))],
) -> list[schemas.ClarificationOut]:
    tender = await load_visible_tender(session, tender_id, principal)
    buyer = owns(principal, tender) or principal.has("bid.view_all")
    query = select(Clarification).where(Clarification.tender_id == tender_id)
    if not buyer:
        visible = [
            and_(Clarification.is_public.is_(True), Clarification.answer.is_not(None)),
            Clarification.asked_by_user_id == principal.user_id,
        ]
        if principal.org_id is not None:
            visible.append(Clarification.asked_by_org_id == principal.org_id)
        query = query.where(or_(*visible))
    rows = (await session.scalars(query.order_by(Clarification.asked_at.desc()))).all()
    return [_clarification_out(c, principal, buyer=buyer) for c in rows]


@router.post("/tenders/{tender_id}/clarifications", response_model=schemas.ClarificationOut, status_code=201)
async def ask_clarification(
    request: Request,
    session: DbSession,
    tender_id: uuid.UUID,
    payload: schemas.ClarificationIn,
    principal: Annotated[Principal, Depends(access("clarification.ask", feature="clarifications"))],
) -> schemas.ClarificationOut:
    tender = await load_visible_tender(session, tender_id, principal)
    if tender.buyer_org_id is None:
        raise AppError(409, "external_tender", "This tender is listed from another portal: ask the buyer there.")
    at = now()
    window_end = tender.clarification_end or tender.bid_submission_end
    if tender.status != "published" or (window_end is not None and window_end <= at):
        raise AppError(409, "conflict", "The clarification window for this tender has closed.")
    if principal.org_id is not None and principal.org_id == tender.buyer_org_id:
        raise forbidden("The buying organisation can't ask clarifications on its own tender.")
    clarification = Clarification(
        tender_id=tender_id,
        question=payload.question,
        asked_by_user_id=principal.user_id,
        asked_by_org_id=principal.org_id,
        asked_by_org_name=principal.org_name,
        is_public=False,
    )
    session.add(clarification)
    await session.commit()
    await emit(
        request,
        "clarification.asked",
        {
            "clarification_id": str(clarification.id),
            "tender_id": str(tender.id),
            "reference_no": tender.reference_no,
            "buyer_org_id": str(tender.buyer_org_id) if tender.buyer_org_id else None,
        },
        principal,
    )
    await audit(
        request,
        principal,
        "clarification.asked",
        "clarification",
        clarification.id,
        f"Asked a clarification on {tender.reference_no}",
    )
    return _clarification_out(clarification, principal, buyer=False)


@router.post("/clarifications/{clarification_id}/answer", response_model=schemas.ClarificationOut)
async def answer_clarification(
    request: Request,
    session: DbSession,
    clarification_id: uuid.UUID,
    payload: schemas.AnswerIn,
    principal: Annotated[Principal, Depends(access("clarification.answer", feature="clarifications"))],
) -> schemas.ClarificationOut:
    clarification = await session.get(Clarification, clarification_id, with_for_update=True)
    if clarification is None:
        raise not_found("Clarification")
    tender = await load_tender(session, clarification.tender_id)
    _require_owner(principal, tender)
    clarification.answer = payload.answer
    clarification.is_public = payload.is_public
    clarification.answered_by = principal.user_id
    clarification.answered_at = now()
    await session.commit()
    await emit(
        request,
        "clarification.answered",
        {
            "clarification_id": str(clarification.id),
            "tender_id": str(tender.id),
            "reference_no": tender.reference_no,
            "asked_by_user_id": str(clarification.asked_by_user_id) if clarification.asked_by_user_id else None,
            "is_public": clarification.is_public,
        },
        principal,
    )
    await audit(
        request,
        principal,
        "clarification.answered",
        "clarification",
        clarification.id,
        f"Answered a clarification on {tender.reference_no}",
    )
    return _clarification_out(clarification, principal, buyer=True)
