"""CSV import of real tenders (/api/tenders/import).

Two modes:
- listing: an administrator lists tenders published on other portals (CPPP, GeM, state e-procurement sites).
  They are searchable, alertable and watchable here; bids and questions go to the original portal.
- draft: a buyer organisation loads its own tenders as drafts, then completes and publishes them as usual.

The same file is first previewed (dry_run, the default), then imported. Re-importing a listing updates it, and a
change to its dates or amounts is recorded as a corrigendum so that watchers are told.
"""

from __future__ import annotations

import contextlib
import os
import uuid
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload
from starlette.datastructures import FormData, UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import Message
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, bad_request, forbidden
from tenderhub_common.security import Principal

from .. import importer, schemas
from ..deps import access, audit, emit
from ..models import Corrigendum, ImportBatch, Tender
from ..rules import FIELD_LABELS, _display
from ..views import now

router = APIRouter(tags=["import"])

MAX_REQUEST_BYTES = importer.MAX_BYTES + 64 * 1024
KEY_FIELDS = (
    "bid_submission_end",
    "bid_opening_at",
    "prebid_meeting_at",
    "estimated_value",
    "emd_amount",
    "tender_fee",
)
LABELS = FIELD_LABELS | {"tender_fee": "Tender fee", "status": "Status"}
_NOT_CSV = {".xlsx", ".xls", ".xlsm", ".ods", ".pdf", ".doc", ".docx", ".zip", ".json", ".xml"}
_EXCEL_MAGIC = (b"PK\x03\x04", b"\xd0\xcf\x11\xe0")

UPLOAD_OPENAPI: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {
                        "file": {"type": "string", "format": "binary"},
                        "mode": {"type": "string", "enum": ["listing", "draft"], "default": "listing"},
                        "dry_run": {"type": "boolean", "default": True},
                        "source_portal": {"type": "string", "maxLength": 60},
                    },
                }
            }
        },
    }
}

Importer = Annotated[Principal, Depends(access("tender.create", "tender.manage_all", any_of=True))]


# ---------- reading the upload ----------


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


def _too_large() -> AppError:
    return AppError(413, "file_too_large", f"The file is larger than {importer.MAX_BYTES // (1024 * 1024)} MB.")


async def _read_form(request: Request) -> FormData:
    """Parse the multipart body with a hard byte cap, so an oversized upload never fills memory or disk."""
    length = request.headers.get("content-length", "")
    if length.isdigit() and int(length) > MAX_REQUEST_BYTES:
        raise _too_large()
    limited = Request(request.scope, receive=_limited(request.receive, MAX_REQUEST_BYTES))
    try:
        return await limited.form(max_files=1, max_fields=8, max_part_size=16 * 1024)
    except _BodyTooLarge as exc:
        raise _too_large() from exc
    except StarletteHTTPException as exc:
        raise bad_request("The upload could not be read.", "invalid_upload") from exc


def _field(form: FormData, name: str) -> str | None:
    value = form.get(name)
    if value is None or isinstance(value, UploadFile):
        return None
    return value.strip() or None


def _filename(name: str | None) -> str:
    base = os.path.basename((name or "").replace("\\", "/")).strip()
    return (base or "import.csv")[:255]


def _check_file(filename: str, raw: bytes) -> None:
    if not raw:
        raise bad_request("The file is empty.", "empty_file")
    if len(raw) > importer.MAX_BYTES:
        raise _too_large()
    extension = os.path.splitext(filename)[1].lower()
    if extension in _NOT_CSV or raw.startswith(_EXCEL_MAGIC):
        raise AppError(
            415,
            "unsupported_file_type",
            "Only CSV files can be imported. In Excel, use File → Save As → CSV UTF-8, then upload that file.",
            {"allowed": ["csv", "tsv", "txt"]},
        )


def _check_mode(principal: Principal, mode: str) -> None:
    if mode == "listing" and not principal.has("tender.manage_all"):
        raise forbidden("Only administrators can list tenders from other portals. Import them as drafts instead.")
    if mode == "draft":
        if not principal.has("tender.create"):
            raise forbidden("You don't have permission to create tenders.")
        if principal.org_id is None or principal.org_type == "vendor":
            raise forbidden("Only buyer organisations can import their own tenders.")


def _problem(exc: importer.FileProblem) -> AppError:
    return AppError(exc.status, exc.code, exc.message, exc.details)


# ---------- planning: what each row will do ----------


def _update_problem(target: Tender, mode: str, principal: Principal) -> str | None:
    """Why this row may not update the existing tender with its reference number, or None if it may."""
    if target.source != "import":
        return "Reference number already used by another tender on TenderHub."
    if mode == "listing":
        if target.buyer_org_id is not None:
            return "Reference number already used by a buyer's own tender."
        if target.status not in ("published", "closed"):
            return f"This listing is {target.status}; it can't be changed by import."
        return None
    if target.buyer_org_id != principal.org_id:
        return "Reference number already used by another tender on TenderHub."
    if target.status != "draft":
        return "This tender is already published: change it with a corrigendum."
    return None


def _diff(target: Tender, values: dict[str, Any], mode: str) -> dict[str, tuple[Any, Any]]:
    """{field: (old, new)} for each value the row would change. A blank cell keeps the current value."""
    changes: dict[str, tuple[Any, Any]] = {}
    for name, new in values.items():
        if name in ("reference_no", "published_at") or (name == "status" and mode == "draft"):
            continue
        old = getattr(target, name)
        if name == "tags":
            if sorted(old or []) != sorted(new):
                changes[name] = (old, new)
        elif _display(old) != _display(new):
            changes[name] = (old, new)
    return changes


def _row_out(parsed: importer.ParsedRow, action: str, tender_id: uuid.UUID | None = None) -> schemas.ImportRowOut:
    v = parsed.values
    return schemas.ImportRowOut(
        row=parsed.row,
        reference_no=v.get("reference_no"),
        title=v.get("title"),
        state_code=v.get("state_code"),
        bid_submission_end=v.get("bid_submission_end"),
        status=v.get("status"),
        action=action,
        tender_id=tender_id,
        errors=[schemas.FieldIssue(**e) for e in parsed.errors],
        warnings=[schemas.FieldIssue(**w) for w in parsed.warnings],
    )


# ---------- writing ----------


def _new_tender(values: dict[str, Any], mode: str, principal: Principal, batch_id: uuid.UUID, at: datetime) -> Tender:
    data = {k: v for k, v in values.items() if k != "tags"}
    tender = Tender(
        id=uuid.uuid4(),
        created_by=principal.user_id,
        created_by_name=principal.name,
        cover_details=[],
        eligibility=[],
        boq=[],
        documents=[],
        corrigenda=[],
        source="import",
        import_batch_id=batch_id,
        is_demo=False,
        **data,
    )
    tender.set_tags(values.get("tags", []))
    if mode == "listing":
        tender.buyer_org_id = None
        tender.published_at = values.get("published_at") or at
    else:
        tender.buyer_org_id = principal.org_id
        tender.buyer_org_name = principal.org_name or ""
        tender.contact_name = values.get("contact_name") or principal.name
        tender.contact_email = values.get("contact_email") or principal.email
    return tender


def _apply_update(
    target: Tender,
    changes: dict[str, tuple[Any, Any]],
    principal: Principal,
    batch_id: uuid.UUID,
    portal: str | None,
) -> dict[str, Any] | None:
    """Apply the changes; returns the corrigendum event payload when a key date or amount changed."""
    for name, (_, new) in changes.items():
        if name == "tags":
            target.set_tags(new)
        else:
            setattr(target, name, new)
    target.import_batch_id = batch_id
    target.version += 1
    key = [
        {"field": name, "label": LABELS.get(name, name), "old": _display(old), "new": _display(new)}
        for name, (old, new) in changes.items()
        if name in KEY_FIELDS
    ]
    if not key or target.status == "draft":
        return None
    number = len(target.corrigenda) + 1
    summary = f"Updated from {portal or 'the source portal'}: " + ", ".join(c["label"] for c in key) + "."
    target.corrigenda.append(
        Corrigendum(
            number=number,
            summary=summary,
            changes=key,
            issued_by=principal.user_id,
            issued_by_name=principal.name,
        )
    )
    return {
        "tender_id": str(target.id),
        "reference_no": target.reference_no,
        "title": target.title,
        "corrigendum_no": number,
        "summary": summary,
    }


def _published_payload(tender: Tender) -> dict[str, Any]:
    return {
        "tender_id": str(tender.id),
        "reference_no": tender.reference_no,
        "title": tender.title,
        "state_code": tender.state_code,
        "domain_key": tender.domain_key,
        "buyer_org_id": str(tender.buyer_org_id) if tender.buyer_org_id else None,
        "estimated_value": float(tender.estimated_value or 0),
        "bid_submission_end": tender.bid_submission_end.isoformat() if tender.bid_submission_end else None,
    }


# ---------- routes ----------


@router.get("/tenders/import/template.csv")
async def import_template(_: Importer) -> Response:
    return Response(
        "\ufeff" + importer.template_csv(),  # the BOM makes Excel read the file as UTF-8
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="tenderhub-import-template.csv"'},
    )


@router.get("/tenders/import/columns", response_model=list[schemas.ImportColumn])
async def import_columns(_: Importer) -> list[schemas.ImportColumn]:
    return [
        schemas.ImportColumn(
            field=name,
            aliases=list(dict.fromkeys(aliases[1:])) or [name],
            required_for=[mode for mode, fields in importer.REQUIRED.items() if name in fields],
        )
        for name, aliases in importer.COLUMNS.items()
    ]


@router.get("/tenders/import/batches", response_model=list[schemas.ImportBatchOut])
async def import_batches(
    session: DbSession, principal: Importer, limit: Annotated[int, Query(ge=1, le=100)] = 20
) -> list[schemas.ImportBatchOut]:
    query = select(ImportBatch).order_by(ImportBatch.created_at.desc()).limit(limit)
    if not principal.has("tender.manage_all"):
        if principal.org_id is None:
            return []
        query = query.where(ImportBatch.org_id == principal.org_id, ImportBatch.mode == "draft")
    return [schemas.ImportBatchOut.model_validate(b, from_attributes=True) for b in await session.scalars(query)]


@router.post("/tenders/import", response_model=schemas.ImportResult, openapi_extra=UPLOAD_OPENAPI)
async def import_tenders(request: Request, session: DbSession, principal: Importer) -> schemas.ImportResult:
    form = await _read_form(request)
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise bad_request("Choose a CSV file to import.", "file_required")
        mode = _field(form, "mode") or "listing"
        if mode not in importer.REQUIRED:
            raise bad_request("mode must be listing or draft.", "invalid_mode")
        dry_run = (_field(form, "dry_run") or "true").lower() not in ("false", "0", "no", "off")
        default_portal = (_field(form, "source_portal") or "")[:60] or None
        _check_mode(principal, mode)
        filename = _filename(upload.filename)
        raw = await upload.read(importer.MAX_BYTES + 1)
    finally:
        with contextlib.suppress(Exception):
            await form.close()
    _check_file(filename, raw)

    at = now()
    try:
        headers, data = importer.read_csv(importer.decode(raw))
    except importer.FileProblem as exc:
        raise _problem(exc) from exc
    columns, ignored = importer.map_columns(headers)
    missing = [name for name in importer.REQUIRED[mode] if name not in columns]
    if missing:
        raise AppError(
            422,
            "missing_columns",
            "The file is missing required columns: " + ", ".join(missing) + ".",
            [
                {"field": name, "message": "Add a column named " + " or ".join(f"“{a}”" for a in aliases[1:4])}
                for name in missing
                for aliases in [importer.COLUMNS[name]]
            ],
        )
    parsed = [
        importer.parse_row(number, cells, columns, mode=mode, default_portal=default_portal, at=at)
        for number, cells in data
    ]

    # Which rows create a tender, which update one, and which can't be imported.
    references = [p.values["reference_no"] for p in parsed if p.values.get("reference_no")]
    existing: dict[str, Tender] = {}
    if references:
        query = select(Tender).where(Tender.reference_no.in_(set(references))).options(selectinload(Tender.corrigenda))
        if not dry_run:
            query = query.with_for_update(of=Tender)
        existing = {t.reference_no: t for t in await session.scalars(query)}
    first_seen: dict[str, int] = {}
    plan: list[tuple[importer.ParsedRow, str, Tender | None, dict[str, tuple[Any, Any]]]] = []
    for p in parsed:
        reference = p.values.get("reference_no")
        target = existing.get(reference) if reference else None
        if reference:
            if reference in first_seen:
                p.error("reference_no", f"Repeats row {first_seen[reference]}.")
            else:
                first_seen[reference] = p.row
        if target is not None and not p.errors:
            problem = _update_problem(target, mode, principal)
            if problem:
                p.error("reference_no", problem)
        if p.errors:
            plan.append((p, "error", None, {}))
        elif target is None:
            plan.append((p, "create", None, {}))
        else:
            changes = _diff(target, p.values, mode)
            plan.append((p, "update" if changes else "unchanged", target, changes))

    actions = [action for _, action, _, _ in plan]
    counts = {action: actions.count(action) for action in ("create", "update", "unchanged", "error")}
    summary = schemas.ImportSummary(
        total=len(plan),
        valid=len(plan) - counts["error"],
        errors=counts["error"],
        create=counts["create"],
        update=counts["update"],
        unchanged=counts["unchanged"],
        warnings=sum(1 for p, action, _, _ in plan if action != "error" and p.warnings),
    )
    result = schemas.ImportResult(
        dry_run=dry_run,
        mode=mode,
        filename=filename,
        columns=sorted(columns, key=list(importer.COLUMNS).index),
        ignored_columns=ignored,
        summary=summary,
        rows=[_row_out(p, action, target.id if target else None) for p, action, target, _ in plan],
    )
    if dry_run:
        return result
    if counts["create"] + counts["update"] == 0:
        raise AppError(422, "nothing_to_import", "No row can be imported: fix the errors and try again.")

    batch = ImportBatch(
        id=uuid.uuid4(),
        filename=filename,
        mode=mode,
        source_portal=default_portal,
        org_id=principal.org_id,
        created_by=principal.user_id,
        created_by_name=principal.name,
        total_rows=len(plan),
        created_count=counts["create"],
        updated_count=counts["update"],
        skipped_count=counts["error"] + counts["unchanged"],
    )
    session.add(batch)
    rows: list[schemas.ImportRowOut] = []
    published: list[Tender] = []
    updated: list[uuid.UUID] = []
    corrigenda: list[dict[str, Any]] = []
    for p, action, target, changes in plan:
        if action == "create":
            tender = _new_tender(p.values, mode, principal, batch.id, at)
            session.add(tender)
            if tender.status == "published":
                published.append(tender)
            elif tender.status == "closed":
                updated.append(tender.id)
            rows.append(_row_out(p, action, tender.id))
        elif action == "update" and target is not None:
            portal = p.values.get("source_portal") or target.source_portal
            corrigendum = _apply_update(target, changes, principal, batch.id, portal)
            if corrigendum:
                corrigenda.append(corrigendum)
            if target.status != "draft":
                updated.append(target.id)
            rows.append(_row_out(p, action, target.id))
        else:
            rows.append(_row_out(p, action, target.id if target else None))
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise AppError(
            409, "conflict", "Another change used one of these reference numbers meanwhile: preview the file again."
        ) from exc

    for tender in published:
        await emit(request, "tender.published", _published_payload(tender), principal)
    for payload in corrigenda:
        await emit(request, "tender.corrigendum_issued", payload, principal)
    for tender_id in updated:
        await emit(request, "tender.updated", {"tender_id": str(tender_id)}, principal)
    await audit(
        request,
        principal,
        "tender.imported",
        "import_batch",
        batch.id,
        f"Imported {filename}: {counts['create']} new, {counts['update']} updated, "
        f"{counts['error']} skipped with errors",
        after={"mode": mode, "created": counts["create"], "updated": counts["update"], "errors": counts["error"]},
    )
    return result.model_copy(update={"rows": rows, "batch_id": batch.id})
