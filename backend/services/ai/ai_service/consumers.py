"""Event handlers for consumer group `ai`: keep the vector index in step with tenders and documents, and stop UI
agent sessions when their login session ends."""

from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping
from typing import Any

from tenderhub_common.events import Event, Handler

from .indexing import Indexer

log = logging.getLogger(__name__)


def build_handlers(indexer: Indexer, agent: Any = None) -> Mapping[str, Handler]:
    async def on_tender(event: Event) -> None:
        tender_id = event.payload.get("tender_id")
        if tender_id:
            await indexer.index_tender(str(tender_id))

    async def on_document_uploaded(event: Event) -> None:
        if event.payload.get("document_id"):
            await indexer.ingest_document(event.payload)

    async def on_document_deleted(event: Event) -> None:
        if event.payload.get("document_id"):
            await indexer.remove_document(event.payload)

    async def on_session_ended(event: Event) -> None:
        # Logout, revoked session, suspended user, password reset: the agent stops with the login session.
        user_id = event.payload.get("user_id")
        if agent is None or not user_id:
            return
        sid = event.payload.get("sid")
        await agent.end_login_session(
            uuid.UUID(str(user_id)), str(sid) if sid else None, str(event.payload.get("reason") or "session_ended")
        )

    return {
        "tender.*": on_tender,
        "document.uploaded": on_document_uploaded,
        "document.deleted": on_document_deleted,
        "auth.session_ended": on_session_ended,
    }
