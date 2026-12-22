"""Public document routes (/api/documents → /documents)."""

from __future__ import annotations

import contextlib
import hashlib
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Annotated, Any

import anyio.to_thread
from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select
from starlette.datastructures import FormData, UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import Message
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, bad_request, forbidden, not_found
from tenderhub_common.security import CurrentUser, Principal, optional_principal

from ..access import TenderLookup, can_delete, can_view, resolve_link
from ..models import Document
from ..rules import EXTENSIONS, MAX_REQUEST_BYTES, RULES, SNIFF_BYTES, safe_filename, sniff
from ..schemas import DocumentOut, DocumentUrl
from ..storage import CHUNK, inline_type

router = APIRouter(tags=["documents"])

UPLOAD_OPENAPI: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file", "kind"],
                    "properties": {
                        "file": {"type": "string", "format": "binary"},
                        "kind": {"type": "string", "enum": sorted(RULES)},
                        "title": {"type": "string", "maxLength": 200},
                        "linked_entity_type": {"type": "string"},
                        "linked_entity_id": {"type": "string", "format": "uuid"},
                    },
                }
            }
        },
    }
}


class _BodyTooLarge(Exception):
    pass


def _limited(receive: Callable[[], Awaitable[Message]], limit: int) -> Callable[[], Awaitable[Message]]:
    received = 0

    async def wrapped() -> Message:
        nonlocal received
        message = await receive()
        if message["type"] == "http.request":
            received += len(message.get("body", b""))
            if received > limit:
                raise _BodyTooLarge
        return message

    return wrapped


def _too_large(max_bytes: int) -> AppError:
    return AppError(413, "file_too_large", f"The file is larger than {max_bytes // (1024 * 1024)} MB.")


async def _read_form(request: Request) -> FormData:
    """Parse the multipart body with a hard byte cap, so an oversized upload never fills memory or disk."""
    length = request.headers.get("content-length", "")
    if length.isdigit() and int(length) > MAX_REQUEST_BYTES:
        raise _too_large(MAX_REQUEST_BYTES)
    limited = Request(request.scope, receive=_limited(request.receive, MAX_REQUEST_BYTES))
    try:
        return await limited.form(max_files=1, max_fields=8, max_part_size=16 * 1024)
    except _BodyTooLarge as exc:
        raise _too_large(MAX_REQUEST_BYTES) from exc
    except StarletteHTTPException as exc:
        raise bad_request("The upload could not be read.", "invalid_upload") from exc


def _field(form: FormData, name: str) -> str | None:
    value = form.get(name)
    if value is None or isinstance(value, UploadFile):
        return None
    value = value.strip()
    return value or None


def _measure(upload: UploadFile) -> tuple[int, bytes, str]:
    """Size, first bytes for sniffing, and sha256, reading the spooled file in chunks."""
    handle = upload.file
    handle.seek(0)
    head = handle.read(SNIFF_BYTES)
    digest = hashlib.sha256(head)
    size = len(head)
    while chunk := handle.read(CHUNK):
        digest.update(chunk)
        size += len(chunk)
    handle.seek(0)
    return size, head, digest.hexdigest()


def _lookup(request: Request) -> TenderLookup:
    return TenderLookup(request.app.state.tender)


Lookup = Annotated[TenderLookup, Depends(_lookup)]


@router.post("/documents", status_code=201, response_model=DocumentOut, openapi_extra=UPLOAD_OPENAPI)
async def upload_document(request: Request, principal: CurrentUser, db: DbSession, lookup: Lookup) -> Document:
    form = await _read_form(request)
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise bad_request("Choose a file to upload.", "file_required")
        kind = _field(form, "kind") or ""
        rule = RULES.get(kind)
        if rule is None:
            raise bad_request(f"kind must be one of: {', '.join(sorted(RULES))}.", "invalid_kind")
        if rule.permissions and not principal.has_any(*rule.permissions):
            raise forbidden("You don't have permission to upload this kind of document.")
        if rule.feature and not await request.app.state.features.allows(rule.feature, principal):
            raise AppError(403, "feature_disabled", "Document uploads are turned off by your administrator.")

        link_type = _field(form, "linked_entity_type")
        raw_link_id = _field(form, "linked_entity_id")
        try:
            link_id = uuid.UUID(raw_link_id) if raw_link_id else None
        except ValueError as exc:
            raise bad_request("linked_entity_id must be a UUID.", "invalid_link") from exc
        title = (_field(form, "title") or "")[:200] or None

        size, head, sha256 = await anyio.to_thread.run_sync(_measure, upload)
        if size == 0:
            raise bad_request("The file is empty.", "empty_file")
        if size > rule.max_bytes:
            raise _too_large(rule.max_bytes)
        content_type = sniff(head, upload.filename or "")
        if content_type not in rule.types:
            allowed = sorted({EXTENSIONS[t].lstrip(".") for t in rule.types})
            raise AppError(
                415,
                "unsupported_file_type",
                f"This file type isn't allowed here. Allowed: {', '.join(allowed)}.",
                {"allowed": allowed},
            )

        linked_type, linked_id, shared_org = await resolve_link(principal, rule, link_type, link_id, lookup)
        storage = request.app.state.storage
        key = storage.make_key(kind, EXTENSIONS[content_type])
        await storage.put(key, upload.file, content_type)
    finally:
        await form.close()

    doc = Document(
        kind=kind,
        title=title,
        filename=safe_filename(upload.filename or "file", content_type),
        content_type=content_type,
        size=size,
        sha256=sha256,
        storage_backend=storage.backend,
        storage_key=key,
        visibility=rule.visibility,
        owner_user_id=principal.user_id,
        owner_org_id=principal.org_id,
        linked_entity_type=linked_type,
        linked_entity_id=linked_id,
        shared_org_id=shared_org,
    )
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    bus = request.app.state.bus
    await bus.publish_safe(
        "document.uploaded",
        {
            "document_id": str(doc.id),
            "kind": doc.kind,
            "filename": doc.filename,
            "content_type": doc.content_type,
            "size": doc.size,
            "owner_user_id": str(doc.owner_user_id),
            "owner_org_id": str(doc.owner_org_id) if doc.owner_org_id else None,
            "visibility": doc.visibility,
            "linked_entity_type": doc.linked_entity_type,
            "linked_entity_id": str(doc.linked_entity_id) if doc.linked_entity_id else None,
        },
        actor_id=str(principal.user_id),
    )
    await record_audit(
        bus,
        action="document.uploaded",
        entity_type="document",
        entity_id=doc.id,
        summary=f"Uploaded {doc.kind.replace('_', ' ')} {doc.filename} ({doc.size} bytes)",
        principal=principal,
        after={
            "kind": doc.kind,
            "filename": doc.filename,
            "linked_entity_type": doc.linked_entity_type,
            "linked_entity_id": str(doc.linked_entity_id) if doc.linked_entity_id else None,
        },
        request=request,
    )
    return doc


@router.get("/documents", response_model=list[DocumentOut])
async def list_documents(
    principal: CurrentUser,
    db: DbSession,
    lookup: Lookup,
    kind: str | None = None,
    linked_entity_type: str | None = None,
    linked_entity_id: uuid.UUID | None = None,
) -> list[Document]:
    query = select(Document).where(Document.deleted_at.is_(None))
    if kind:
        query = query.where(Document.kind == kind)
    if linked_entity_type:
        query = query.where(Document.linked_entity_type == linked_entity_type)
    if linked_entity_id:
        query = query.where(Document.linked_entity_id == linked_entity_id)
    if not linked_entity_id and kind != "knowledge":
        # Without a specific entity, list only the caller's own or their organisation's documents.
        owners = [Document.owner_user_id == principal.user_id]
        if principal.org_id:
            owners.append(Document.owner_org_id == principal.org_id)
        query = query.where(or_(*owners))
    rows = (await db.execute(query.order_by(Document.created_at.desc()).limit(200))).scalars().all()
    return [doc for doc in rows if await can_view(principal, doc, lookup)]


async def _visible(db: DbSession, document_id: uuid.UUID, principal: Principal, lookup: TenderLookup) -> Document:
    doc = await db.get(Document, document_id)
    if doc is None or not await can_view(principal, doc, lookup):
        raise not_found("Document")
    return doc


@router.get("/documents/{document_id}", response_model=DocumentOut)
async def get_document(document_id: uuid.UUID, principal: CurrentUser, db: DbSession, lookup: Lookup) -> Document:
    return await _visible(db, document_id, principal, lookup)


@router.get("/documents/{document_id}/url", response_model=DocumentUrl)
async def document_url(
    request: Request, document_id: uuid.UUID, principal: CurrentUser, db: DbSession, lookup: Lookup
) -> DocumentUrl:
    doc = await _visible(db, document_id, principal, lookup)
    ttl = request.app.state.settings.url_ttl_seconds
    url = await request.app.state.storage.url(
        document_id=doc.id, key=doc.storage_key, filename=doc.filename, content_type=doc.content_type, ttl=ttl
    )
    return DocumentUrl(url=url, expires_in=ttl)


def stream_document(request: Request, doc: Document) -> StreamingResponse:
    disposition = "inline" if inline_type(doc.content_type) else "attachment"
    return StreamingResponse(
        request.app.state.storage.stream(doc.storage_key),
        media_type=doc.content_type,
        headers={
            "Content-Length": str(doc.size),
            "Content-Disposition": f'{disposition}; filename="{doc.filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=300",
        },
    )


@router.get("/documents/{document_id}/content")
async def document_content(
    request: Request,
    document_id: uuid.UUID,
    db: DbSession,
    lookup: Lookup,
    principal: Annotated[Principal | None, Depends(optional_principal)],
    exp: Annotated[int | None, Query()] = None,
    sig: Annotated[str | None, Query(max_length=128)] = None,
) -> StreamingResponse:
    doc = await db.get(Document, document_id)
    if doc is None or doc.deleted_at is not None:
        raise not_found("Document")
    if exp is not None and sig:
        if not request.app.state.signer.verify(doc.id, exp, sig):
            raise AppError(403, "link_expired", "This link has expired. Open the document again.")
    elif principal is None:
        raise AppError(401, "unauthorized", "Sign in to continue.")
    elif not await can_view(principal, doc, lookup):
        raise not_found("Document")
    return stream_document(request, doc)


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(
    request: Request, document_id: uuid.UUID, principal: CurrentUser, db: DbSession, lookup: Lookup
) -> Response:
    doc = await _visible(db, document_id, principal, lookup)
    if not can_delete(principal, doc):
        raise forbidden("Only the uploader or an administrator can delete this document.")
    doc.deleted_at = datetime.now(UTC)
    await db.commit()
    # Metadata is already gone; an orphaned blob is harmless, so a storage error doesn't fail the request.
    with contextlib.suppress(Exception):
        await request.app.state.storage.delete(doc.storage_key)
    bus = request.app.state.bus
    await bus.publish_safe(
        "document.deleted", {"document_id": str(doc.id), "kind": doc.kind}, actor_id=str(principal.user_id)
    )
    await record_audit(
        bus,
        action="document.deleted",
        entity_type="document",
        entity_id=doc.id,
        summary=f"Deleted {doc.kind.replace('_', ' ')} {doc.filename}",
        principal=principal,
        before={"kind": doc.kind, "filename": doc.filename},
        request=request,
    )
    return Response(status_code=204)
