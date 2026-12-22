"""Audit log and mail log for administrators."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from tenderhub_common.db import DbSession
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import require_permissions

from ..models import AuditLog, MailLog
from ..schemas import AuditFacets, AuditOut, MailLogOut

router = APIRouter(prefix="/admin", tags=["admin"])
AuditViewer = Depends(require_permissions("admin.audit.view"))


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/audit", response_model=Page[AuditOut], dependencies=[AuditViewer])
async def audit_log(
    db: DbSession,
    paging: Pagination,
    q: Annotated[str | None, Query(max_length=200)] = None,
    actor_id: uuid.UUID | None = None,
    action: Annotated[str | None, Query(max_length=100)] = None,
    entity_type: Annotated[str | None, Query(max_length=50)] = None,
    entity_id: Annotated[str | None, Query(max_length=100)] = None,
    date_from: Annotated[datetime | None, Query(alias="from")] = None,
    date_to: Annotated[datetime | None, Query(alias="to")] = None,
) -> Page[AuditOut]:
    where = []
    if q:
        pattern = f"%{_escape_like(q.strip())}%"
        where.append(
            or_(
                AuditLog.summary.ilike(pattern, escape="\\"),
                AuditLog.actor_email.ilike(pattern, escape="\\"),
                AuditLog.action.ilike(pattern, escape="\\"),
                AuditLog.entity_id.ilike(pattern, escape="\\"),
            )
        )
    if actor_id:
        where.append(AuditLog.actor_id == actor_id)
    if action:
        where.append(AuditLog.action == action)
    if entity_type:
        where.append(AuditLog.entity_type == entity_type)
    if entity_id:
        where.append(AuditLog.entity_id == entity_id)
    if date_from:
        where.append(AuditLog.at >= date_from)
    if date_to:
        where.append(AuditLog.at <= date_to)
    total = await db.scalar(select(func.count()).select_from(AuditLog).where(*where)) or 0
    rows = (
        await db.execute(
            select(AuditLog)
            .where(*where)
            .order_by(AuditLog.at.desc(), AuditLog.id.desc())
            .offset(paging.offset)
            .limit(paging.page_size)
        )
    ).scalars()
    return Page[AuditOut](
        items=[AuditOut.model_validate(r) for r in rows], total=total, page=paging.page, page_size=paging.page_size
    )


@router.get("/audit/facets", response_model=AuditFacets, dependencies=[AuditViewer])
async def audit_facets(db: DbSession) -> AuditFacets:
    actions = (await db.execute(select(AuditLog.action).distinct().order_by(AuditLog.action))).scalars().all()
    types = (await db.execute(select(AuditLog.entity_type).distinct().order_by(AuditLog.entity_type))).scalars().all()
    return AuditFacets(actions=list(actions), entity_types=list(types))


@router.get(
    "/mail-log", response_model=Page[MailLogOut], dependencies=[Depends(require_permissions("admin.system.view"))]
)
async def mail_log(db: DbSession, paging: Pagination, status: str | None = None) -> Page[MailLogOut]:
    where = [MailLog.status == status] if status else []
    total = await db.scalar(select(func.count()).select_from(MailLog).where(*where)) or 0
    rows = (
        await db.execute(
            select(MailLog)
            .where(*where)
            .order_by(MailLog.created_at.desc(), MailLog.id)
            .offset(paging.offset)
            .limit(paging.page_size)
        )
    ).scalars()
    return Page[MailLogOut](
        items=[MailLogOut.model_validate(r) for r in rows], total=total, page=paging.page, page_size=paging.page_size
    )
