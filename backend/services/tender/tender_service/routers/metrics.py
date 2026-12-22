"""Dashboards and analytics."""

from __future__ import annotations

import statistics
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from tenderhub_common.db import DbSession
from tenderhub_common.reference import DOMAIN_BY_KEY, DOMAINS, STATES
from tenderhub_common.security import Principal

from .. import schemas
from ..deps import access
from ..enums import ACTIVE_BID_STATUSES
from ..models import Bid, SavedSearch, Tender, Watch
from ..views import cards, now

router = APIRouter(prefix="/metrics", tags=["metrics"])
Scope = Literal["all", "mine"]
VALUE_BANDS: tuple[tuple[str, float, float | None], ...] = (
    ("< ₹10 L", 0, 1_000_000),
    ("₹10 L \u2013 50 L", 1_000_000, 5_000_000),
    ("₹50 L \u2013 1 Cr", 5_000_000, 10_000_000),
    ("₹1 \u2013 5 Cr", 10_000_000, 50_000_000),
    ("₹5 \u2013 25 Cr", 50_000_000, 250_000_000),
    ("₹25 \u2013 100 Cr", 250_000_000, 1_000_000_000),
    ("> ₹100 Cr", 1_000_000_000, None),
)
DISCOUNT_BANDS: tuple[tuple[str, float, float | None], ...] = (
    ("Above estimate", -1000, 0),
    ("0\u20135%", 0, 5),
    ("5\u201310%", 5, 10),
    ("10\u201315%", 10, 15),
    ("15\u201320%", 15, 20),
    ("20\u201325%", 20, 25),
    ("> 25%", 25, None),
)


def _csv(value: str | None) -> list[str]:
    return [v.strip() for v in (value or "").split(",") if v.strip()][:50]


def base_conditions(
    principal: Principal,
    *,
    scope: Scope = "all",
    states: str | None = None,
    domains: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> list[ColumnElement[bool]]:
    conds: list[ColumnElement[bool]] = []
    if scope == "mine" and principal.org_id is not None:
        conds.append(Tender.buyer_org_id == principal.org_id)
    else:
        conds.append(Tender.status != "draft")
    if _csv(states):
        conds.append(Tender.state_code.in_(_csv(states)))
    if _csv(domains):
        conds.append(Tender.domain_key.in_(_csv(domains)))
    if date_from is not None:
        conds.append(Tender.published_at >= date_from)
    if date_to is not None:
        conds.append(Tender.published_at <= date_to)
    return conds


class Filters:
    def __init__(
        self,
        scope: Scope = "all",
        states: str | None = None,
        domains: str | None = None,
        date_from: Annotated[datetime | None, Query(alias="from")] = None,
        date_to: Annotated[datetime | None, Query(alias="to")] = None,
    ) -> None:
        self.scope: Scope = scope
        self.states = states
        self.domains = domains
        self.date_from = date_from
        self.date_to = date_to

    def conditions(self, principal: Principal) -> list[ColumnElement[bool]]:
        return base_conditions(
            principal,
            scope=self.scope,
            states=self.states,
            domains=self.domains,
            date_from=self.date_from,
            date_to=self.date_to,
        )


def _active(at: datetime) -> ColumnElement[bool]:
    return and_(Tender.status == "published", Tender.bid_submission_end > at)


def _month_start(at: datetime, back: int = 0) -> datetime:
    year, month = at.year, at.month - back
    while month <= 0:
        month += 12
        year -= 1
    return datetime(year, month, 1, tzinfo=UTC)


def _fy_start(at: datetime) -> datetime:
    year = at.year if at.month >= 4 else at.year - 1
    return datetime(year, 4, 1, tzinfo=UTC)


async def _trend(session: AsyncSession, conds: list[ColumnElement[bool]], months: int) -> list[dict[str, Any]]:
    at = now()
    start = _month_start(at, months - 1)
    month = func.date_trunc("month", Tender.published_at)
    published = await session.execute(
        select(month, func.count(), func.coalesce(func.sum(Tender.estimated_value), 0))
        .where(*conds, Tender.published_at >= start)
        .group_by(month)
    )
    award_month = func.date_trunc("month", Tender.awarded_at)
    awarded = await session.execute(
        select(award_month, func.count()).where(*conds, Tender.awarded_at >= start).group_by(award_month)
    )
    pub = {m.strftime("%Y-%m"): (c, float(v)) for m, c, v in published.all() if m}
    aw = {m.strftime("%Y-%m"): c for m, c in awarded.all() if m}
    points = []
    for back in range(months - 1, -1, -1):
        key = _month_start(at, back).strftime("%Y-%m")
        count, value = pub.get(key, (0, 0.0))
        points.append({"month": key, "published": count, "awarded": aw.get(key, 0), "value": value})
    return points


async def _avg_bids(session: AsyncSession, conds: list[ColumnElement[bool]]) -> float:
    per_tender = (
        select(Bid.tender_id, func.count().label("n"))
        .join(Tender, Tender.id == Bid.tender_id)
        .where(
            *conds, Bid.status.in_(ACTIVE_BID_STATUSES), Tender.status.in_(("closed", "under_evaluation", "awarded"))
        )
        .group_by(Bid.tender_id)
        .subquery()
    )
    value = await session.scalar(select(func.avg(per_tender.c.n)))
    return round(float(value or 0), 1)


@router.get("/overview", response_model=schemas.Overview)
async def overview(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("dashboard.view"))],
    scope: Scope = "all",
) -> schemas.Overview:
    at = now()
    conds = base_conditions(principal, scope=scope)
    active = and_(*conds, _active(at))
    row = (
        await session.execute(
            select(
                func.count().filter(active),
                func.coalesce(func.sum(Tender.estimated_value).filter(active), 0),
                func.count().filter(active, Tender.bid_submission_end <= at + timedelta(days=7)),
                func.count().filter(Tender.published_at >= _month_start(at)),
                func.count().filter(Tender.published_at >= _month_start(at, 1), Tender.published_at < _month_start(at)),
                func.coalesce(func.sum(Tender.award_amount).filter(Tender.awarded_at >= _fy_start(at)), 0),
                func.count().filter(Tender.status != "draft"),
                func.count(func.distinct(Tender.state_code)).filter(Tender.status != "draft"),
            ).where(*conds)
        )
    ).one()
    trend = [
        schemas.TrendPoint(month=p["month"], published=p["published"], value=p["value"])
        for p in await _trend(session, conds, 12)
    ]
    my: dict[str, Any] = {}
    if principal.user_id:
        my["watchlist"] = (
            await session.scalar(select(func.count()).select_from(Watch).where(Watch.user_id == principal.user_id)) or 0
        )
        my["saved_searches"] = (
            await session.scalar(
                select(func.count()).select_from(SavedSearch).where(SavedSearch.user_id == principal.user_id)
            )
            or 0
        )
    if principal.org_id is not None and principal.has_any("tender.create", "bid.evaluate", "bid.award"):
        org_rows = await session.execute(
            select(Tender.status, func.count()).where(Tender.buyer_org_id == principal.org_id).group_by(Tender.status)
        )
        by_status = dict(org_rows.all())
        my |= {
            "drafts": by_status.get("draft", 0),
            "published": by_status.get("published", 0),
            "awaiting_evaluation": by_status.get("closed", 0) + by_status.get("under_evaluation", 0),
            "awarded": by_status.get("awarded", 0),
        }
    if principal.org_id is not None and principal.has("bid.view_own"):
        bid_rows = await session.execute(
            select(Bid.status, func.count()).where(Bid.vendor_org_id == principal.org_id).group_by(Bid.status)
        )
        bids = dict(bid_rows.all())
        won = bids.get("awarded", 0)
        lost = bids.get("not_awarded", 0) + bids.get("disqualified", 0)
        my |= {
            "bid_drafts": bids.get("draft", 0),
            "bids_submitted": sum(bids.get(s, 0) for s in ACTIVE_BID_STATUSES),
            "bids_won": won,
            "bids_pending": bids.get("submitted", 0) + bids.get("technically_qualified", 0),
            "win_rate": round(won / (won + lost) * 100, 1) if (won + lost) else None,
        }
    return schemas.Overview(
        active_tenders=row[0],
        active_value=float(row[1]),
        closing_this_week=row[2],
        published_this_month=row[3],
        published_last_month=row[4],
        awarded_value_ytd=float(row[5]),
        avg_bids_per_tender=await _avg_bids(session, conds),
        total_tenders=row[6],
        states_covered=row[7],
        trend=trend,
        my=my,
    )


_DASH = Depends(access("analytics.view", "dashboard.view", any_of=True))


@router.get("/by-state", response_model=list[schemas.StateMetric])
async def by_state(
    session: DbSession, principal: Annotated[Principal, _DASH], filters: Annotated[Filters, Depends()]
) -> list[schemas.StateMetric]:
    at = now()
    rows = await session.execute(
        select(
            Tender.state_code,
            func.count(),
            func.count().filter(_active(at)),
            func.coalesce(func.sum(Tender.estimated_value).filter(Tender.status != "cancelled"), 0),
        )
        .where(*filters.conditions(principal))
        .group_by(Tender.state_code)
    )
    stats = {code: (count, active, float(value)) for code, count, active, value in rows.all()}
    return [
        schemas.StateMetric(
            state_code=s.code,
            state_name=s.name,
            region=s.region,
            tile_x=s.tile_x,
            tile_y=s.tile_y,
            count=stats.get(s.code, (0, 0, 0.0))[0],
            active=stats.get(s.code, (0, 0, 0.0))[1],
            value=stats.get(s.code, (0, 0, 0.0))[2],
        )
        for s in STATES
    ]


@router.get("/by-domain", response_model=list[schemas.DomainMetric])
async def by_domain(
    session: DbSession, principal: Annotated[Principal, _DASH], filters: Annotated[Filters, Depends()]
) -> list[schemas.DomainMetric]:
    at = now()
    rows = await session.execute(
        select(
            Tender.domain_key,
            func.count(),
            func.count().filter(_active(at)),
            func.coalesce(func.sum(Tender.estimated_value).filter(Tender.status != "cancelled"), 0),
        )
        .where(*filters.conditions(principal))
        .group_by(Tender.domain_key)
    )
    stats = {key: (count, active, float(value)) for key, count, active, value in rows.all()}
    result = [
        schemas.DomainMetric(
            domain_key=d.key,
            domain_name=d.name,
            icon=d.icon,
            count=stats.get(d.key, (0, 0, 0.0))[0],
            active=stats.get(d.key, (0, 0, 0.0))[1],
            value=stats.get(d.key, (0, 0, 0.0))[2],
        )
        for d in DOMAINS
    ]
    return sorted(result, key=lambda m: -m.count)


@router.get("/timeline", response_model=list[schemas.TimelinePoint])
async def timeline(
    session: DbSession,
    principal: Annotated[Principal, _DASH],
    filters: Annotated[Filters, Depends()],
    months: Annotated[int, Query(ge=1, le=36)] = 12,
) -> list[schemas.TimelinePoint]:
    return [schemas.TimelinePoint(**p) for p in await _trend(session, filters.conditions(principal), months)]


@router.get("/status", response_model=list[schemas.StatusCount])
async def status_counts(
    session: DbSession, principal: Annotated[Principal, _DASH], filters: Annotated[Filters, Depends()]
) -> list[schemas.StatusCount]:
    rows = await session.execute(
        select(Tender.status, func.count()).where(*filters.conditions(principal)).group_by(Tender.status)
    )
    counts = dict(rows.all())
    order = ["draft", "published", "closed", "under_evaluation", "awarded", "cancelled"]
    return [schemas.StatusCount(status=s, count=counts[s]) for s in order if s in counts]


@router.get("/closing-soon", response_model=list[schemas.TenderCard])
async def closing_soon(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("tender.view"))],
    days: Annotated[int, Query(ge=1, le=90)] = 7,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    states: str | None = None,
    domains: str | None = None,
) -> list[schemas.TenderCard]:
    at = now()
    conds = base_conditions(principal, states=states, domains=domains)
    tenders = list(
        (
            await session.scalars(
                select(Tender)
                .where(*conds, _active(at), Tender.bid_submission_end <= at + timedelta(days=days))
                .order_by(Tender.bid_submission_end.asc())
                .limit(limit)
            )
        ).all()
    )
    return await cards(session, tenders, principal)


@router.get("/top-buyers", response_model=list[schemas.TopBuyer])
async def top_buyers(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("analytics.view"))],
    filters: Annotated[Filters, Depends()],
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> list[schemas.TopBuyer]:
    rows = await session.execute(
        select(
            Tender.buyer_org_id,
            Tender.buyer_org_name,
            func.min(Tender.state_code),
            func.count(),
            func.coalesce(func.sum(Tender.estimated_value), 0),
        )
        .where(*filters.conditions(principal))
        .group_by(Tender.buyer_org_id, Tender.buyer_org_name)
        .order_by(func.count().desc())
        .limit(limit)
    )
    return [
        schemas.TopBuyer(org_id=org_id, org_name=name or "", state_code=state, count=count, value=float(value))
        for org_id, name, state, count, value in rows.all()
    ]


@router.get("/value-distribution", response_model=list[schemas.ValueBand])
async def value_distribution(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("analytics.view"))],
    filters: Annotated[Filters, Depends()],
) -> list[schemas.ValueBand]:
    columns = []
    for _, low, high in VALUE_BANDS:
        cond = Tender.estimated_value >= low
        if high is not None:
            cond = and_(cond, Tender.estimated_value < high)
        columns.append(func.count().filter(cond))
    row = (await session.execute(select(*columns).where(*filters.conditions(principal)))).one()
    return [
        schemas.ValueBand(band=label, min=low, max=high, count=row[i])
        for i, (label, low, high) in enumerate(VALUE_BANDS)
    ]


@router.get("/market", response_model=schemas.Market)
async def market(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("analytics.market", feature="market_intel"))],
    domain: str | None = None,
    state: str | None = None,
) -> schemas.Market:
    conds: list[ColumnElement[bool]] = [Tender.status == "awarded", Tender.award_amount.is_not(None)]
    if domain:
        conds.append(Tender.domain_key == domain)
    if state:
        conds.append(Tender.state_code == state)
    discount = (Tender.estimated_value - Tender.award_amount) / func.nullif(Tender.estimated_value, 0) * 100
    count, avg_discount = (await session.execute(select(func.count(), func.avg(discount)).where(*conds))).one()
    band_columns = []
    for _, low, high in DISCOUNT_BANDS:
        cond = discount >= low
        if high is not None:
            cond = and_(cond, discount < high)
        band_columns.append(func.count().filter(cond))
    bands_row = (await session.execute(select(*band_columns).where(*conds))).one()
    bid_counts = (
        (
            await session.execute(
                select(func.count(Bid.id))
                .select_from(Tender)
                .join(Bid, and_(Bid.tender_id == Tender.id, Bid.status.in_(ACTIVE_BID_STATUSES)), isouter=True)
                .where(*conds)
                .group_by(Tender.id)
            )
        )
        .scalars()
        .all()
    )
    winners = await session.execute(
        select(Tender.awarded_vendor_org_name, func.count(), func.coalesce(func.sum(Tender.award_amount), 0))
        .where(*conds)
        .group_by(Tender.awarded_vendor_org_name)
        .order_by(func.count().desc())
        .limit(10)
    )
    per_tender = (
        select(Tender.domain_key.label("domain_key"), func.count(Bid.id).label("n"))
        .select_from(Tender)
        .join(Bid, and_(Bid.tender_id == Tender.id, Bid.status.in_(ACTIVE_BID_STATUSES)), isouter=True)
        .where(Tender.status.in_(("closed", "under_evaluation", "awarded")), *conds[2:])
        .group_by(Tender.id, Tender.domain_key)
        .subquery()
    )
    competition = await session.execute(
        select(per_tender.c.domain_key, func.avg(per_tender.c.n))
        .group_by(per_tender.c.domain_key)
        .order_by(func.avg(per_tender.c.n).desc())
    )
    recent = (await session.scalars(select(Tender).where(*conds).order_by(Tender.awarded_at.desc()).limit(10))).all()
    return schemas.Market(
        awarded_count=count,
        avg_discount_pct=round(float(avg_discount), 2) if avg_discount is not None else None,
        median_bids=float(statistics.median(bid_counts)) if bid_counts else None,
        discount_distribution=[
            {"band": label, "count": bands_row[i]} for i, (label, _, _) in enumerate(DISCOUNT_BANDS)
        ],
        top_winners=[
            {"org_name": name or "", "wins": wins, "value": float(value)} for name, wins, value in winners.all()
        ],
        competition_by_domain=[
            {
                "domain_key": key,
                "domain_name": DOMAIN_BY_KEY[key].name if key in DOMAIN_BY_KEY else key,
                "avg_bids": round(float(avg), 1),
            }
            for key, avg in competition.all()
            if key
        ],
        recent_awards=[
            schemas.RecentAward(
                tender_id=t.id,
                reference_no=t.reference_no,
                title=t.title,
                vendor_org_name=t.awarded_vendor_org_name,
                amount=float(t.award_amount) if t.award_amount is not None else None,
                estimated_value=float(t.estimated_value) if t.estimated_value is not None else None,
                discount_pct=round(
                    (float(t.estimated_value) - float(t.award_amount)) / float(t.estimated_value) * 100, 2
                )
                if t.estimated_value and t.award_amount is not None
                else None,
                awarded_at=t.awarded_at,
            )
            for t in recent
        ],
    )


@router.get("/bidder", response_model=schemas.BidderMetrics)
async def bidder(
    session: DbSession,
    principal: Annotated[Principal, Depends(access("bid.view_own"))],
) -> schemas.BidderMetrics:
    org = principal.org_id or uuid.UUID(int=0)
    rows = await session.execute(select(Bid.status, func.count()).where(Bid.vendor_org_id == org).group_by(Bid.status))
    counts = dict(rows.all())
    won = counts.get("awarded", 0)
    lost = counts.get("not_awarded", 0) + counts.get("disqualified", 0)
    pending = counts.get("submitted", 0) + counts.get("technically_qualified", 0)
    value_won = await session.scalar(
        select(func.coalesce(func.sum(Tender.award_amount), 0)).where(Tender.awarded_vendor_org_id == org)
    )
    domain_rows = await session.execute(
        select(Tender.domain_key, func.count(), func.count().filter(Bid.status == "awarded"))
        .join(Tender, Tender.id == Bid.tender_id)
        .where(Bid.vendor_org_id == org, Bid.status.in_(ACTIVE_BID_STATUSES))
        .group_by(Tender.domain_key)
        .order_by(func.count().desc())
    )
    month = func.date_trunc("month", Bid.submitted_at)
    start = _month_start(now(), 11)
    month_rows = await session.execute(
        select(month, func.count(), func.count().filter(Bid.status == "awarded"))
        .where(Bid.vendor_org_id == org, Bid.submitted_at >= start, Bid.status.in_(ACTIVE_BID_STATUSES))
        .group_by(month)
    )
    by_month_map = {m.strftime("%Y-%m"): (n, w) for m, n, w in month_rows.all() if m}
    by_month = []
    for back in range(11, -1, -1):
        key = _month_start(now(), back).strftime("%Y-%m")
        submitted, won_in_month = by_month_map.get(key, (0, 0))
        by_month.append({"month": key, "submitted": submitted, "won": won_in_month})
    return schemas.BidderMetrics(
        submitted=sum(counts.get(s, 0) for s in ACTIVE_BID_STATUSES),
        won=won,
        lost=lost,
        pending=pending,
        win_rate=round(won / (won + lost) * 100, 1) if (won + lost) else None,
        value_won=float(value_won or 0),
        by_domain=[
            {
                "domain_key": key,
                "domain_name": DOMAIN_BY_KEY[key].name if key in DOMAIN_BY_KEY else key,
                "bids": n,
                "won": w,
            }
            for key, n, w in domain_rows.all()
        ],
        by_month=by_month,
    )
