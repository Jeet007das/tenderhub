"""The signed-in user's notifications and preferences (/api/notifications → /notifications)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter
from sqlalchemy import func, select, update
from tenderhub_common.db import DbSession
from tenderhub_common.errors import not_found
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import CurrentUser

from ..inbox import default_preference
from ..models import Notification, Preference
from ..schemas import NotificationOut, Preferences, UnreadCount

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("", response_model=Page[NotificationOut])
async def list_notifications(
    principal: CurrentUser, db: DbSession, paging: Pagination, unread_only: bool = False
) -> Page[NotificationOut]:
    where = [Notification.user_id == principal.user_id]
    if unread_only:
        where.append(Notification.read_at.is_(None))
    total = await db.scalar(select(func.count()).select_from(Notification).where(*where)) or 0
    rows = (
        await db.execute(
            select(Notification)
            .where(*where)
            .order_by(Notification.created_at.desc(), Notification.id)
            .offset(paging.offset)
            .limit(paging.page_size)
        )
    ).scalars()
    return Page[NotificationOut](
        items=[NotificationOut.model_validate(r) for r in rows],
        total=total,
        page=paging.page,
        page_size=paging.page_size,
    )


@router.get("/unread-count", response_model=UnreadCount)
async def unread_count(principal: CurrentUser, db: DbSession) -> UnreadCount:
    count = await db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == principal.user_id, Notification.read_at.is_(None))
    )
    return UnreadCount(count=count or 0)


@router.post("/read-all")
async def read_all(principal: CurrentUser, db: DbSession) -> dict[str, int]:
    result = await db.execute(
        update(Notification)
        .where(Notification.user_id == principal.user_id, Notification.read_at.is_(None))
        .values(read_at=datetime.now(UTC))
    )
    await db.commit()
    return {"updated": int(getattr(result, "rowcount", 0) or 0)}


@router.get("/preferences", response_model=Preferences)
async def get_preferences(principal: CurrentUser, db: DbSession) -> Preferences:
    row = await db.get(Preference, principal.user_id)
    return Preferences.model_validate(row or default_preference(principal.user_id))


@router.put("/preferences", response_model=Preferences)
async def put_preferences(body: Preferences, principal: CurrentUser, db: DbSession) -> Preferences:
    row = await db.get(Preference, principal.user_id)
    if row is None:
        row = Preference(user_id=principal.user_id)
        db.add(row)
    for field, value in body.model_dump().items():
        setattr(row, field, value)
    await db.commit()
    return Preferences.model_validate(row)


@router.post("/{notification_id}/read", response_model=NotificationOut)
async def mark_read(notification_id: uuid.UUID, principal: CurrentUser, db: DbSession) -> Notification:
    row = await db.get(Notification, notification_id)
    if row is None or row.user_id != principal.user_id:
        raise not_found("Notification")
    if row.read_at is None:
        row.read_at = datetime.now(UTC)
        await db.commit()
    return row
