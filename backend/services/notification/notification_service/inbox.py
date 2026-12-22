"""In-app notifications and preferences."""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import Notification, Preference

PREFERENCE_FIELDS = ("email_enabled", "deadline_reminders", "saved_search_alerts", "bid_updates")


def default_preference(user_id: uuid.UUID) -> Preference:
    return Preference(
        user_id=user_id, email_enabled=True, deadline_reminders=True, saved_search_alerts=True, bid_updates=True
    )


async def preferences_for(session: AsyncSession, user_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, Preference]:
    ids = list(dict.fromkeys(user_ids))
    if not ids:
        return {}
    rows = (await session.execute(select(Preference).where(Preference.user_id.in_(ids)))).scalars().all()
    found = {row.user_id: row for row in rows}
    return {uid: found.get(uid) or default_preference(uid) for uid in ids}


async def add_notifications(
    session: AsyncSession, user_ids: Iterable[uuid.UUID], *, type: str, title: str, body: str, link: str | None
) -> int:
    ids = list(dict.fromkeys(user_ids))
    session.add_all(Notification(user_id=uid, type=type, title=title[:200], body=body[:2000], link=link) for uid in ids)
    await session.commit()
    return len(ids)


def as_uuids(values: Iterable[object]) -> list[uuid.UUID]:
    result: list[uuid.UUID] = []
    for value in values:
        try:
            result.append(value if isinstance(value, uuid.UUID) else uuid.UUID(str(value)))
        except ValueError:
            continue
    return list(dict.fromkeys(result))
