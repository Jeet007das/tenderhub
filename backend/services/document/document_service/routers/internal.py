"""Service-to-service routes. The gateway never forwards /internal/*."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from tenderhub_common.db import DbSession
from tenderhub_common.errors import not_found
from tenderhub_common.security import require_internal

from ..models import Document
from ..schemas import DocumentOut
from .documents import stream_document

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(require_internal)])


async def _get(db: DbSession, document_id: uuid.UUID) -> Document:
    doc = await db.get(Document, document_id)
    if doc is None or doc.deleted_at is not None:
        raise not_found("Document")
    return doc


@router.get("/documents/{document_id}", response_model=DocumentOut)
async def internal_document(document_id: uuid.UUID, db: DbSession) -> Document:
    return await _get(db, document_id)


@router.get("/documents/{document_id}/content")
async def internal_content(request: Request, document_id: uuid.UUID, db: DbSession) -> StreamingResponse:
    return stream_document(request, await _get(db, document_id))
