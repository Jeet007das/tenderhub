"""Faceted full-text tender search on Postgres (tsvector + pg_trgm)."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import ColumnElement, Select, and_, case, func, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from tenderhub_common.reference import DOMAIN_BY_KEY, STATE_BY_CODE
from tenderhub_common.security import Principal

from . import schemas
from .enums import LABELS
from .models import Tender
from .views import cards

Sort = Literal["relevance", "deadline", "value_desc", "value_asc", "newest"]
ENGLISH: ColumnElement[Any] = literal_column("'english'::regconfig")
_LIST_ITEM = re.compile(r"^[A-Za-z0-9_&.,'() -]{1,100}$")
FACET_LIMIT = 50


def _split(value: str | None) -> list[str]:
    if not value:
        return []
    items = [part.strip() for part in value.split(",") if part.strip()]
    return [item for item in items if _LIST_ITEM.match(item)][:50]


class SearchFilters(BaseModel):
    """Search filters. Saved searches store exactly this shape (minus paging)."""

    q: str | None = Field(default=None, max_length=200)
    states: list[str] = Field(default_factory=list)
    districts: list[str] = Field(default_factory=list)
    domains: list[str] = Field(default_factory=list)
    categories: list[str] = Field(default_factory=list)
    tender_types: list[str] = Field(default_factory=list)
    procurement_categories: list[str] = Field(default_factory=list)
    statuses: list[str] = Field(default_factory=lambda: ["published"])
    min_value: float | None = Field(default=None, ge=0)
    max_value: float | None = Field(default=None, ge=0)
    closing_from: datetime | None = None
    closing_to: datetime | None = None
    emd_exempt: bool | None = None
    mse_preference: bool | None = None
    org_id: uuid.UUID | None = None
    sort: Sort = "relevance"

    @field_validator("q")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        value = (value or "").strip()
        return value or None

    @field_validator(
        "states",
        "districts",
        "domains",
        "categories",
        "tender_types",
        "procurement_categories",
        "statuses",
        mode="before",
    )
    @classmethod
    def _lists(cls, value: Any) -> Any:
        if isinstance(value, str):
            return _split(value)
        if isinstance(value, list):
            return [str(v) for v in value if isinstance(v, str | int) and _LIST_ITEM.match(str(v))][:50]
        return value

    @field_validator("statuses")
    @classmethod
    def _no_drafts(cls, value: list[str]) -> list[str]:
        # Search never shows drafts; those live under /tenders/mine.
        cleaned = [v for v in value if v != "draft"]
        return cleaned or ["published"]


def search_filters(
    q: Annotated[str | None, Query(max_length=200)] = None,
    states: str | None = None,
    districts: str | None = None,
    domains: str | None = None,
    categories: str | None = None,
    tender_types: str | None = None,
    procurement_categories: str | None = None,
    statuses: str | None = None,
    min_value: Annotated[float | None, Query(ge=0)] = None,
    max_value: Annotated[float | None, Query(ge=0)] = None,
    closing_from: datetime | None = None,
    closing_to: datetime | None = None,
    emd_exempt: bool | None = None,
    mse_preference: bool | None = None,
    org_id: uuid.UUID | None = None,
    sort: Sort = "relevance",
) -> SearchFilters:
    data: dict[str, Any] = {
        "q": q,
        "states": states,
        "districts": districts,
        "domains": domains,
        "categories": categories,
        "tender_types": tender_types,
        "procurement_categories": procurement_categories,
        "min_value": min_value,
        "max_value": max_value,
        "closing_from": closing_from,
        "closing_to": closing_to,
        "emd_exempt": emd_exempt,
        "mse_preference": mse_preference,
        "org_id": org_id,
        "sort": sort,
    }
    if statuses:
        data["statuses"] = statuses
    return SearchFilters.model_validate({k: v for k, v in data.items() if v is not None})


def _tsquery(q: str) -> ColumnElement[Any]:
    return func.websearch_to_tsquery(ENGLISH, q)


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


_OPERATORS = re.compile(r'"|(^|\s)-\S|\sor\s', re.IGNORECASE)


def text_condition(q: str) -> ColumnElement[bool]:
    clauses = [
        Tender.search_vector.bool_op("@@")(_tsquery(q)),
        Tender.reference_no.ilike(f"{_escape_like(q)}%", escape="\\"),
    ]
    if not _OPERATORS.search(q):
        # Typo tolerance only for plain queries: a fuzzy title match would undo "-word" or "quoted phrase".
        # `title %> q` is word similarity (q close to some part of the title), so one misspelt word in a
        # long title still matches; whole-string similarity (`%`) would not.
        clauses.append(Tender.title.bool_op("%>")(q))
    return or_(*clauses)


DIMENSIONS: dict[str, Any] = {
    "states": Tender.state_code,
    "domains": Tender.domain_key,
    "statuses": Tender.status,
    "tender_types": Tender.tender_type,
    "procurement_categories": Tender.procurement_category,
}


def conditions(f: SearchFilters, *, exclude: str | None = None) -> list[ColumnElement[bool]]:
    """Filters as SQL. `exclude` drops one facet dimension so its own counts stay useful."""
    conds: list[ColumnElement[bool]] = [Tender.status != "draft"]
    if f.q:
        conds.append(text_condition(f.q))
    for name, column in DIMENSIONS.items():
        values = getattr(f, name)
        if name != exclude and values:
            conds.append(column.in_(values))
    if f.districts:
        conds.append(Tender.district.in_(f.districts))
    if f.categories:
        conds.append(Tender.category.in_(f.categories))
    if f.min_value is not None:
        conds.append(Tender.estimated_value >= f.min_value)
    if f.max_value is not None:
        conds.append(Tender.estimated_value <= f.max_value)
    if f.closing_from is not None:
        conds.append(Tender.bid_submission_end >= f.closing_from)
    if f.closing_to is not None:
        conds.append(Tender.bid_submission_end <= f.closing_to)
    if f.emd_exempt is not None:
        conds.append(Tender.emd_exempt_allowed.is_(f.emd_exempt))
    if f.mse_preference is not None:
        conds.append(Tender.mse_preference.is_(f.mse_preference))
    if f.org_id is not None:
        conds.append(Tender.buyer_org_id == f.org_id)
    return conds


def ordered(query: Select[Tender], f: SearchFilters) -> Select[Tender]:
    sort = f.sort if (f.sort != "relevance" or f.q) else "newest"
    if sort == "relevance" and f.q:
        exact = case((func.lower(Tender.reference_no) == f.q.lower(), 100.0), else_=0.0)
        rank = exact + func.ts_rank_cd(Tender.search_vector, _tsquery(f.q)) + func.word_similarity(f.q, Tender.title)
        return query.order_by(rank.desc(), Tender.published_at.desc().nulls_last(), Tender.id)
    if sort == "deadline":
        return query.order_by(Tender.bid_submission_end.asc().nulls_last(), Tender.id)
    if sort == "value_desc":
        return query.order_by(Tender.estimated_value.desc().nulls_last(), Tender.id)
    if sort == "value_asc":
        return query.order_by(Tender.estimated_value.asc().nulls_last(), Tender.id)
    return query.order_by(Tender.published_at.desc().nulls_last(), Tender.created_at.desc(), Tender.id)


def _label(dimension: str, key: str) -> str:
    if dimension == "states":
        state = STATE_BY_CODE.get(key)
        return state.name if state else key
    if dimension == "domains":
        domain = DOMAIN_BY_KEY.get(key)
        return domain.name if domain else key
    group = {
        "statuses": "tender_statuses",
        "tender_types": "tender_types",
        "procurement_categories": "procurement_categories",
    }[dimension]
    return LABELS[group].get(key, key)


async def facets(session: AsyncSession, f: SearchFilters) -> schemas.Facets:
    result: dict[str, list[schemas.FacetBucket]] = {}
    for name, column in DIMENSIONS.items():
        rows = await session.execute(
            select(column, func.count())
            .where(and_(*conditions(f, exclude=name)), column.is_not(None))
            .group_by(column)
            .order_by(func.count().desc())
            .limit(FACET_LIMIT)
        )
        result[name] = [schemas.FacetBucket(key=key, label=_label(name, key), count=count) for key, count in rows.all()]
    return schemas.Facets(**result)


async def run_search(
    session: AsyncSession, f: SearchFilters, *, page: int, page_size: int, principal: Principal
) -> schemas.SearchResponse:
    conds = conditions(f)
    total = await session.scalar(select(func.count()).select_from(Tender).where(*conds)) or 0
    query = ordered(select(Tender).where(*conds), f).offset((page - 1) * page_size).limit(page_size)
    tenders = list((await session.scalars(query)).all())
    return schemas.SearchResponse(
        items=await cards(session, tenders, principal),
        total=total,
        page=page,
        page_size=page_size,
        facets=await facets(session, f),
    )


async def matching_ids(session: AsyncSession, f: SearchFilters, *, limit: int = 5000) -> list[Tender]:
    query = ordered(select(Tender).where(*conditions(f)), f).limit(limit)
    return list((await session.scalars(query)).all())
