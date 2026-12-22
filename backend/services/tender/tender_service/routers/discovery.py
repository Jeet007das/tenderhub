"""Reference data, saved searches, calendar and recommendations."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import ValidationError
from sqlalchemy import ColumnElement, func, or_, select
from tenderhub_common.db import DbSession
from tenderhub_common.demo import VENDOR_ORGS
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.reference import DOMAINS, STATES
from tenderhub_common.security import Principal

from .. import schemas
from ..deps import access
from ..enums import LABELS
from ..models import Bid, SavedSearch, Tender, Watch
from ..search import SearchFilters, conditions
from ..views import cards, days_left, now

router = APIRouter(tags=["discovery"])
log = logging.getLogger("tender.discovery")


# ---------- meta ----------


@router.get("/meta/states")
async def meta_states(_: Annotated[Principal, Depends(access())]) -> list[dict[str, Any]]:
    return [
        {
            "code": s.code,
            "name": s.name,
            "kind": s.kind,
            "region": s.region,
            "tile_x": s.tile_x,
            "tile_y": s.tile_y,
            "capital": s.capital,
            "districts": list(s.districts),
        }
        for s in STATES
    ]


@router.get("/meta/domains")
async def meta_domains(_: Annotated[Principal, Depends(access())]) -> list[dict[str, Any]]:
    return [{"key": d.key, "name": d.name, "icon": d.icon, "categories": list(d.categories)} for d in DOMAINS]


@router.get("/meta/enums")
async def meta_enums(_: Annotated[Principal, Depends(access())]) -> dict[str, list[dict[str, str]]]:
    return {group: [{"value": k, "label": v} for k, v in values.items()] for group, values in LABELS.items()}


# ---------- saved searches ----------


def _filters(raw: dict[str, Any]) -> SearchFilters:
    try:
        return SearchFilters.model_validate(raw)
    except ValidationError as exc:
        details = [{"field": ".".join(str(p) for p in e["loc"]), "message": e["msg"]} for e in exc.errors()]
        raise AppError(422, "validation_error", "Some filters are invalid.", details) from exc


def _stored(f: SearchFilters) -> dict[str, Any]:
    return f.model_dump(mode="json", exclude_defaults=True)


async def _saved_out(session: DbSession, saved: SavedSearch) -> schemas.SavedSearchOut:
    f = _filters(saved.filters)
    since = max(saved.created_at, now() - timedelta(days=7))
    new = await session.scalar(
        select(func.count()).select_from(Tender).where(*conditions(f), Tender.published_at > since)
    )
    return schemas.SavedSearchOut(
        id=saved.id,
        name=saved.name,
        filters=saved.filters,
        alert_enabled=saved.alert_enabled,
        alert_frequency=saved.alert_frequency,  # type: ignore[arg-type]
        created_at=saved.created_at,
        last_alerted_at=saved.last_alerted_at,
        new_matches=new or 0,
    )


_SAVED = Depends(access("tender.view", feature="saved_searches"))


@router.get("/saved-searches", response_model=list[schemas.SavedSearchOut])
async def list_saved(session: DbSession, principal: Annotated[Principal, _SAVED]) -> list[schemas.SavedSearchOut]:
    rows = (
        await session.scalars(
            select(SavedSearch).where(SavedSearch.user_id == principal.user_id).order_by(SavedSearch.created_at.desc())
        )
    ).all()
    return [await _saved_out(session, s) for s in rows]


@router.post("/saved-searches", response_model=schemas.SavedSearchOut, status_code=201)
async def create_saved(
    session: DbSession, payload: schemas.SavedSearchIn, principal: Annotated[Principal, _SAVED]
) -> schemas.SavedSearchOut:
    count = await session.scalar(
        select(func.count()).select_from(SavedSearch).where(SavedSearch.user_id == principal.user_id)
    )
    if (count or 0) >= 50:
        raise AppError(409, "conflict", "You can keep up to 50 saved searches.")
    saved = SavedSearch(
        user_id=principal.user_id,
        name=payload.name,
        filters=_stored(_filters(payload.filters)),
        alert_enabled=payload.alert_enabled,
        alert_frequency=payload.alert_frequency,
    )
    session.add(saved)
    await session.commit()
    await session.refresh(saved)
    return await _saved_out(session, saved)


async def _own_saved(session: DbSession, saved_id: uuid.UUID, principal: Principal) -> SavedSearch:
    saved = await session.get(SavedSearch, saved_id)
    if saved is None or saved.user_id != principal.user_id:
        raise not_found("Saved search")
    return saved


@router.patch("/saved-searches/{saved_id}", response_model=schemas.SavedSearchOut)
async def update_saved(
    session: DbSession,
    saved_id: uuid.UUID,
    payload: schemas.SavedSearchPatch,
    principal: Annotated[Principal, _SAVED],
) -> schemas.SavedSearchOut:
    saved = await _own_saved(session, saved_id, principal)
    if payload.name is not None:
        saved.name = payload.name
    if payload.filters is not None:
        saved.filters = _stored(_filters(payload.filters))
    if payload.alert_enabled is not None:
        saved.alert_enabled = payload.alert_enabled
    if payload.alert_frequency is not None:
        saved.alert_frequency = payload.alert_frequency
    await session.commit()
    await session.refresh(saved)
    return await _saved_out(session, saved)


@router.delete("/saved-searches/{saved_id}", status_code=204, response_class=Response)
async def delete_saved(session: DbSession, saved_id: uuid.UUID, principal: Annotated[Principal, _SAVED]) -> Response:
    saved = await _own_saved(session, saved_id, principal)
    await session.delete(saved)
    await session.commit()
    return Response(status_code=204)


# ---------- calendar ----------

_EVENT_FIELDS = {
    "bid_submission_end": Tender.bid_submission_end,
    "bid_opening": Tender.bid_opening_at,
    "prebid_meeting": Tender.prebid_meeting_at,
    "clarification_end": Tender.clarification_end,
}


@router.get("/calendar", response_model=list[schemas.CalendarEvent])
async def calendar(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("tender.view", feature="calendar"))],
    date_from: Annotated[datetime | None, Query(alias="from")] = None,
    date_to: Annotated[datetime | None, Query(alias="to")] = None,
    scope: Literal["watchlist", "mine", "all"] = "watchlist",
) -> list[schemas.CalendarEvent]:
    start = date_from or now() - timedelta(days=31)
    end = date_to or now() + timedelta(days=62)
    if end - start > timedelta(days=370):
        raise AppError(422, "validation_error", "The calendar range can be at most a year.")
    conds: list[ColumnElement[bool]] = [Tender.status.in_(("published", "closed", "under_evaluation", "awarded"))]
    if scope == "watchlist":
        conds.append(Tender.id.in_(select(Watch.tender_id).where(Watch.user_id == principal.user_id)))
    elif scope == "mine":
        mine: list[ColumnElement[bool]] = []
        if principal.org_id is not None:
            mine.append(Tender.buyer_org_id == principal.org_id)
            mine.append(Tender.id.in_(select(Bid.tender_id).where(Bid.vendor_org_id == principal.org_id)))
        mine.append(Tender.id.in_(select(Watch.tender_id).where(Watch.user_id == principal.user_id)))
        conds.append(or_(*mine))
    events: list[schemas.CalendarEvent] = []
    for kind, column in _EVENT_FIELDS.items():
        rows = await session.execute(
            select(Tender.id, Tender.reference_no, Tender.title, Tender.state_code, column)
            .where(*conds, column >= start, column <= end)
            .order_by(column)
            .limit(500)
        )
        events.extend(
            schemas.CalendarEvent(
                id=f"{tid}:{kind}", tender_id=tid, reference_no=ref, title=title, type=kind, at=at, state_code=state
            )
            for tid, ref, title, state, at in rows.all()
            if at is not None  # the range filter already excludes NULLs; this narrows the type
        )
    return sorted(events, key=lambda e: e.at)[:1500]


# ---------- recommendations ----------


async def _org_profile(request: Request, principal: Principal) -> dict[str, Any]:
    """The vendor profile from identity, or the demo record when identity is unreachable."""
    org_id = principal.org_id
    if org_id is None:
        return {}
    client = getattr(request.app.state, "identity", None)
    if client is not None:
        try:
            data = await client.get(f"/internal/organizations/{org_id}")
            if isinstance(data, dict):
                return data
        except AppError:
            log.info("identity unavailable; using demo profile for recommendations")
    demo = next((o for o in VENDOR_ORGS if o.id == org_id), None)
    if demo is None:
        return {}
    return {
        "domains": list(demo.domains),
        "state_code": demo.state_code,
        "states_served": [],
        "turnover_cr": demo.turnover_cr,
        "msme": demo.msme,
        "startup": demo.startup,
    }


@router.get("/recommendations", response_model=list[schemas.Recommendation])
async def recommendations(
    request: Request,
    session: DbSession,
    principal: Annotated[Principal, Depends(access("bid.submit"))],
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> list[schemas.Recommendation]:
    profile = await _org_profile(request, principal)
    domains = set(profile.get("domains") or [])
    states = {s for s in [profile.get("state_code"), *(profile.get("states_served") or [])] if s}
    turnover = profile.get("turnover_cr")
    small = bool(profile.get("msme") or profile.get("startup"))
    at = now()
    conds = [Tender.status == "published", Tender.bid_submission_end > at + timedelta(hours=12)]
    if domains:
        conds.append(Tender.domain_key.in_(domains))
    if principal.org_id is not None:
        conds.append(Tender.id.not_in(select(Bid.tender_id).where(Bid.vendor_org_id == principal.org_id)))
        conds.append(or_(Tender.buyer_org_id.is_(None), Tender.buyer_org_id != principal.org_id))
    candidates = list(
        (await session.scalars(select(Tender).where(*conds).order_by(Tender.bid_submission_end).limit(400))).all()
    )
    scored: list[tuple[int, Tender, list[str]]] = []
    for t in candidates:
        score = 30
        reasons: list[str] = []
        if t.domain_key in domains:
            score += 30
            reasons.append("Matches your domains")
        if t.state_code in states:
            score += 15
            reasons.append("In a state you serve")
        if t.min_turnover_cr is not None and turnover is not None:
            if float(turnover) >= float(t.min_turnover_cr):
                score += 10
                reasons.append(f"Your turnover meets the ₹{float(t.min_turnover_cr):g} Cr minimum")
            else:
                score -= 25
                reasons.append(f"Needs ₹{float(t.min_turnover_cr):g} Cr turnover")
        if small and t.emd_exempt_allowed:
            score += 8
            reasons.append("EMD exemption for MSE/startups")
        left = days_left(t, at) or 0
        if left >= 10:
            score += 5
            reasons.append(f"{left} days to prepare")
        elif left <= 3:
            score -= 5
            reasons.append("Closing very soon")
        scored.append((max(0, min(100, score)), t, reasons))
    scored.sort(key=lambda item: (-item[0], item[1].bid_submission_end or at))
    top = scored[:limit]
    base = await cards(session, [t for _, t, _ in top], principal)
    return [
        schemas.Recommendation(**c.model_dump(), match_score=score, reasons=reasons)
        for c, (score, _, reasons) in zip(base, top, strict=True)
    ]
