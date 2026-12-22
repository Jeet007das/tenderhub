"""Service-to-service routes (X-Internal-Token). The gateway never forwards /internal/*."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from tenderhub_common.db import DbSession
from tenderhub_common.errors import not_found
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import require_internal

from .. import schemas
from ..enums import ACTIVE_BID_STATUSES
from ..models import Bid, SavedSearch, Tender, Watch
from ..search import SearchFilters, conditions
from ..views import detail, detail_query, load_tender, now

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(require_internal)])


@router.get("/tenders/{tender_id}", response_model=schemas.TenderDetail)
async def internal_tender(session: DbSession, tender_id: uuid.UUID) -> schemas.TenderDetail:
    return await detail(session, await load_tender(session, tender_id), None)


@router.get("/tenders", response_model=Page[schemas.TenderDetail])
async def internal_tenders(
    session: DbSession,
    paging: Pagination,
    updated_since: datetime | None = None,
    include_drafts: bool = False,
) -> Page[schemas.TenderDetail]:
    conds = [] if include_drafts else [Tender.status != "draft"]
    if updated_since is not None:
        conds.append(Tender.updated_at >= updated_since)
    total = await session.scalar(select(func.count()).select_from(Tender).where(*conds)) or 0
    tenders = (
        await session.scalars(
            detail_query()
            .where(*conds)
            .order_by(Tender.updated_at, Tender.id)
            .offset(paging.offset)
            .limit(paging.page_size)
        )
    ).all()
    return Page[schemas.TenderDetail](
        items=[await detail(session, t, None) for t in tenders],
        total=total,
        page=paging.page,
        page_size=paging.page_size,
    )


@router.get("/tenders/{tender_id}/watchers", response_model=list[uuid.UUID])
async def watchers(session: DbSession, tender_id: uuid.UUID) -> list[uuid.UUID]:
    return list((await session.scalars(select(Watch.user_id).where(Watch.tender_id == tender_id))).all())


@router.get("/tenders/{tender_id}/participants")
async def participants(session: DbSession, tender_id: uuid.UUID) -> dict[str, Any]:
    tender = await session.get(Tender, tender_id)
    if tender is None:
        raise not_found("Tender")
    rows = (
        await session.execute(
            select(Bid.vendor_org_id, Bid.created_by, Bid.submitted_by).where(
                Bid.tender_id == tender_id, Bid.status.in_(ACTIVE_BID_STATUSES)
            )
        )
    ).all()
    users = {str(u) for _, created, submitted in rows for u in (created, submitted) if u}
    return {
        "buyer_org_id": str(tender.buyer_org_id) if tender.buyer_org_id else None,
        "bidder_org_ids": sorted({str(org) for org, _, _ in rows}),
        "bidder_user_ids": sorted(users),
    }


@router.get("/bids/{bid_id}")
async def internal_bid(session: DbSession, bid_id: uuid.UUID) -> dict[str, Any]:
    row = (
        await session.execute(
            select(Bid.id, Bid.tender_id, Bid.vendor_org_id, Bid.status, Tender.buyer_org_id, Tender.status)
            .join(Tender, Tender.id == Bid.tender_id)
            .where(Bid.id == bid_id)
        )
    ).first()
    if row is None:
        raise not_found("Bid")
    return {
        "id": str(row[0]),
        "tender_id": str(row[1]),
        "vendor_org_id": str(row[2]),
        "status": row[3],
        "buyer_org_id": str(row[4]) if row[4] else None,
        "tender_status": row[5],
        "tender_deadline_passed": row[5] in ("closed", "under_evaluation", "awarded"),
    }


@router.get("/saved-searches/matches")
async def saved_search_matches(session: DbSession, tender_id: uuid.UUID) -> list[dict[str, Any]]:
    tender = await session.get(Tender, tender_id)
    if tender is None or tender.status == "draft":
        return []
    matches: list[dict[str, Any]] = []
    saved_rows = (await session.scalars(select(SavedSearch).where(SavedSearch.alert_enabled.is_(True)))).all()
    for saved in saved_rows:
        try:
            f = SearchFilters.model_validate(saved.filters)
        except ValueError:
            continue
        hit = await session.scalar(
            select(func.count()).select_from(Tender).where(*conditions(f), Tender.id == tender_id)
        )
        if hit:
            matches.append(
                {
                    "user_id": str(saved.user_id),
                    "saved_search_id": str(saved.id),
                    "name": saved.name,
                    "alert_frequency": saved.alert_frequency,
                }
            )
            saved.last_alerted_at = now()
    await session.commit()
    return matches


@router.get("/reminders")
async def reminders(
    session: DbSession, within_hours: Annotated[int, Query(ge=1, le=24 * 14)] = 48
) -> list[dict[str, Any]]:
    at = now()
    window = (
        Tender.status == "published",
        Tender.bid_submission_end > at,
        Tender.bid_submission_end <= at + timedelta(hours=within_hours),
    )
    watch_rows = await session.execute(
        select(Watch.user_id, Tender.id, Tender.reference_no, Tender.title, Tender.bid_submission_end)
        .join(Tender, Tender.id == Watch.tender_id)
        .where(*window)
    )
    draft_rows = await session.execute(
        select(Bid.created_by, Tender.id, Tender.reference_no, Tender.title, Tender.bid_submission_end)
        .join(Tender, Tender.id == Bid.tender_id)
        .where(*window, Bid.status == "draft", Bid.created_by.is_not(None))
    )
    seen: set[tuple[str, str]] = set()
    result = []
    for user_id, tid, ref, title, end in [*watch_rows.all(), *draft_rows.all()]:
        key = (str(user_id), str(tid))
        if key in seen:
            continue
        seen.add(key)
        result.append(
            {
                "user_id": str(user_id),
                "tender_id": str(tid),
                "reference_no": ref,
                "title": title,
                "bid_submission_end": end.isoformat() if end else None,
            }
        )
    return result
