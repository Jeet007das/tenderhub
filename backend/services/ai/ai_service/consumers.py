"""Event handlers for consumer group `ai`: keep the vector index in step with tenders and documents."""

from __future__ import annotations

import logging
from collections.abc import Mapping

from tenderhub_common.events import Event, Handler

from .indexing import Indexer

log = logging.getLogger(__name__)


def build_handlers(indexer: Indexer) -> Mapping[str, Handler]:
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

    return {
        "tender.*": on_tender,
        "document.uploaded": on_document_uploaded,
        "document.deleted": on_document_deleted,
    }
