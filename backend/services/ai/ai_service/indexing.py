"""Keeps Chroma in step with the platform: tenders, uploaded documents and the built-in knowledge base."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tenderhub_common.errors import AppError
from tenderhub_common.http import ServiceClient
from tenderhub_common.security import INTERNAL_HEADER

from .extraction import ExtractionError, chunk_text, extract_text
from .models import KbDocument
from .vectorstore import VectorStore

log = logging.getLogger("ai.indexing")
KNOWLEDGE_DIR = Path(__file__).parent / "knowledge"
PUBLIC_STATUSES = {"published", "closed", "under_evaluation", "awarded", "cancelled"}
MAX_DOCUMENT_BYTES = 25 * 1024 * 1024


def _money(value: Any) -> str:
    try:
        amount = float(value)
    except TypeError, ValueError:
        return "not stated"
    if amount >= 1e7:
        return f"₹{amount / 1e7:.2f} crore"
    if amount >= 1e5:
        return f"₹{amount / 1e5:.2f} lakh"
    return f"₹{amount:,.0f}"


def tender_document(t: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    eligibility = "; ".join(e.get("description", "") for e in (t.get("eligibility") or [])[:10])
    lines = [
        f"{t.get('title')} (reference {t.get('reference_no')})",
        f"Buyer: {t.get('buyer_org_name')}. "
        f"Location: {t.get('district') or ''}, {t.get('state_name') or t.get('state_code')}.",
        f"Domain: {t.get('domain_name') or t.get('domain_key')} / {t.get('category') or ''}. "
        f"Type: {t.get('tender_type')}, {t.get('procurement_category')}.",
        f"Estimated value {_money(t.get('estimated_value'))}; EMD {_money(t.get('emd_amount'))}"
        f"{' (MSE/startup exemption allowed)' if t.get('emd_exempt_allowed') else ''}.",
        f"Bid submission ends {t.get('bid_submission_end')}. Status: {t.get('status')}.",
        str(t.get("summary") or ""),
        str(t.get("description") or "")[:2500],
    ]
    if eligibility:
        lines.append(f"Eligibility: {eligibility}")
    if t.get("min_turnover_cr"):
        lines.append(f"Minimum turnover ₹{t['min_turnover_cr']} crore.")
    text = "\n".join(line for line in lines if line.strip())
    meta = {
        key: t.get(key)
        for key in (
            "reference_no",
            "title",
            "status",
            "state_code",
            "state_name",
            "district",
            "domain_key",
            "domain_name",
            "category",
            "procurement_category",
            "tender_type",
            "buyer_org_id",
            "buyer_org_name",
            "published_at",
            "bid_submission_end",
            "is_demo",
            "version",
            "bid_count",
            "emd_exempt_allowed",
        )
    }
    meta["tender_id"] = str(t.get("id"))
    meta["summary"] = str(t.get("summary") or t.get("description") or "")[:300]
    for money in ("estimated_value", "emd_amount"):
        if t.get(money) is not None:
            meta[money] = float(t[money])
    return text, meta


class Indexer:
    def __init__(
        self,
        vectors: VectorStore,
        sessionmaker: async_sessionmaker[Any],
        tender: ServiceClient,
        document: ServiceClient,
        document_url: str,
        internal_token: str,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.vectors = vectors
        self.sessionmaker = sessionmaker
        self.tender = tender
        self.document = document
        self._raw = httpx.AsyncClient(
            base_url=document_url, timeout=60.0, headers={INTERNAL_HEADER: internal_token}, transport=transport
        )
        self.status: dict[str, Any] = {"running": False, "indexed": 0, "last_run": None, "error": None}

    async def aclose(self) -> None:
        await self._raw.aclose()

    # Tenders -------------------------------------------------------------------------------------------
    async def index_tender_data(self, tenders: list[dict[str, Any]]) -> int:
        public = [t for t in tenders if t.get("status") in PUBLIC_STATUSES]
        hidden = [str(t.get("id")) for t in tenders if t.get("status") not in PUBLIC_STATUSES]
        if hidden:
            await self.vectors.delete("tenders", ids=hidden)
        docs = [tender_document(t) for t in public]
        await self.vectors.upsert("tenders", [str(t["id"]) for t in public], [d[0] for d in docs], [d[1] for d in docs])
        return len(public)

    async def index_tender(self, tender_id: str) -> None:
        try:
            tender = await self.tender.get(f"/internal/tenders/{tender_id}")
        except AppError as exc:
            if exc.status_code == 404:
                await self.vectors.delete("tenders", ids=[tender_id])
                return
            raise
        await self.index_tender_data([tender])

    async def reindex_all(self, page_size: int = 100) -> int:
        if self.status["running"]:
            return 0
        self.status.update(running=True, error=None, indexed=0)
        total = 0
        try:
            page = 1
            while True:
                data = await self.tender.get("/internal/tenders", params={"page": page, "page_size": page_size})
                items = data.get("items", [])
                total += await self.index_tender_data(items)
                self.status["indexed"] = total
                if page * page_size >= int(data.get("total", 0)) or not items:
                    break
                page += 1
            log.info("indexed %d tenders", total)
        except Exception as exc:
            self.status["error"] = type(exc).__name__
            log.warning("tender reindex stopped: %s", type(exc).__name__)
        finally:
            self.status.update(running=False, last_run=datetime.now(UTC).isoformat())
        return total

    # Documents ----------------------------------------------------------------------------------------
    async def ingest_document(self, payload: dict[str, Any]) -> None:
        document_id = str(payload["document_id"])
        kind = str(payload.get("kind", ""))
        if kind == "avatar":
            return
        collection = "knowledge" if kind == "knowledge" else "documents"
        record = KbDocument(
            document_id=uuid.UUID(document_id),
            filename=str(payload.get("filename", ""))[:300],
            kind=kind,
            visibility=str(payload.get("visibility") or "private"),
            owner_org_id=uuid.UUID(str(payload["owner_org_id"])) if payload.get("owner_org_id") else None,
            linked_entity_type=str(payload.get("linked_entity_type") or "")[:30] or None,
            linked_entity_id=str(payload.get("linked_entity_id") or "") or None,
            content_type=str(payload.get("content_type") or "")[:120] or None,
            size=int(payload.get("size") or 0),
            status="queued",
        )
        try:
            if int(payload.get("size") or 0) > MAX_DOCUMENT_BYTES:
                raise ExtractionError("The file is too large to index.")
            response = await self._raw.get(f"/internal/documents/{document_id}/content")
            if response.status_code != 200:
                raise ExtractionError(f"The document service returned HTTP {response.status_code}.")
            text = extract_text(response.content, str(payload.get("content_type", "")), record.filename)
            chunks = chunk_text(text)
            await self.vectors.delete(collection, where={"document_id": document_id})
            meta = {
                "document_id": document_id,
                "filename": record.filename,
                "kind": kind,
                "visibility": record.visibility,
                "owner_org_id": str(record.owner_org_id) if record.owner_org_id else "",
                "linked_entity_type": payload.get("linked_entity_type") or "",
                "linked_entity_id": record.linked_entity_id or "",
                "source": "upload",
            }
            await self.vectors.upsert(
                collection,
                [f"doc:{document_id}:{n}" for n in range(len(chunks))],
                chunks,
                [meta | {"chunk": n} for n in range(len(chunks))],
            )
            record.status, record.chunks, record.indexed_at = "indexed", len(chunks), datetime.now(UTC)
        except (ExtractionError, httpx.HTTPError) as exc:
            record.status, record.error = "failed", str(exc)[:300]
        except Exception as exc:
            record.status, record.error = "failed", f"Indexing failed ({type(exc).__name__})."
            log.warning("document ingestion failed: %s", type(exc).__name__)
        async with self.sessionmaker() as session:
            await session.merge(record)
            await session.commit()

    async def reingest_documents(self) -> int:
        """Embed every indexed upload again (after the embedding model changed). Returns how many were queued."""
        async with self.sessionmaker() as session:
            rows = list(await session.scalars(select(KbDocument).where(KbDocument.status == "indexed")))
        for row in rows:
            await self.ingest_document(
                {
                    "document_id": str(row.document_id),
                    "kind": row.kind,
                    "filename": row.filename,
                    "content_type": row.content_type or "",
                    "size": row.size,
                    "visibility": row.visibility,
                    "owner_org_id": str(row.owner_org_id) if row.owner_org_id else None,
                    "linked_entity_type": row.linked_entity_type,
                    "linked_entity_id": row.linked_entity_id,
                }
            )
        return len(rows)

    async def remove_document(self, payload: dict[str, Any]) -> None:
        document_id = str(payload["document_id"])
        for collection in ("documents", "knowledge"):
            await self.vectors.delete(collection, where={"document_id": document_id})
        async with self.sessionmaker() as session:
            record = await session.get(KbDocument, uuid.UUID(document_id))
            if record is not None:
                await session.delete(record)
                await session.commit()

    # Built-in knowledge ---------------------------------------------------------------------------------
    async def seed_knowledge(self) -> int:
        ids, texts, metas = [], [], []
        for path in sorted(KNOWLEDGE_DIR.glob("*.md")):
            body = path.read_text(encoding="utf-8")
            title = body.splitlines()[0].lstrip("# ").strip() if body else path.stem
            for n, chunk in enumerate(chunk_text(body, 350, 50)):
                ids.append(f"kb:{path.stem}:{n}")
                texts.append(chunk)
                metas.append({"source": "builtin", "slug": path.stem, "title": title, "visibility": "public"})
        # Re-seed when the built-in articles change (file added, removed or resized); else skip the embedding cost.
        if await self.vectors.count("knowledge", where={"source": "builtin"}) == len(ids):
            return 0
        await self.vectors.delete("knowledge", where={"source": "builtin"})
        await self.vectors.upsert("knowledge", ids, texts, metas)
        return len(ids)
