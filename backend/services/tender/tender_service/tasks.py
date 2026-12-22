"""Background work: closing tenders whose bidding window has passed."""

from __future__ import annotations

import asyncio
import logging

from fastapi import FastAPI
from sqlalchemy import update

from .models import Tender
from .views import now

log = logging.getLogger("tender.tasks")


async def close_expired(app: FastAPI) -> int:
    async with app.state.db.sessionmaker() as session:
        rows = (
            await session.execute(
                update(Tender)
                .where(Tender.status == "published", Tender.bid_submission_end <= now())
                .values(status="closed", version=Tender.version + 1)
                .returning(Tender.id, Tender.reference_no, Tender.title, Tender.buyer_org_id)
            )
        ).all()
        await session.commit()
    for tender_id, reference_no, title, buyer_org_id in rows:
        await app.state.bus.publish_safe(
            "tender.closed",
            {
                "tender_id": str(tender_id),
                "reference_no": reference_no,
                "title": title,
                "buyer_org_id": str(buyer_org_id) if buyer_org_id else None,
            },
        )
    if rows:
        log.info("closed %d tenders past their deadline", len(rows))
    return len(rows)


async def close_loop(app: FastAPI, interval: int) -> None:
    while True:
        try:
            await close_expired(app)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("closing expired tenders failed")
        await asyncio.sleep(interval)
