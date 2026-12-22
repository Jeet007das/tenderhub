"""Who may link, view and delete documents. Bid documents ask the tender service about the bid and tender."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from tenderhub_common.errors import AppError, bad_request, forbidden
from tenderhub_common.http import ServiceClient
from tenderhub_common.security import Principal

from .models import Document
from .rules import KindRule

AFTER_DEADLINE = {"closed", "under_evaluation", "awarded"}


class TenderLookup:
    """Per-request cache over the tender service's internal routes."""

    def __init__(self, client: ServiceClient) -> None:
        self.client = client
        self._cache: dict[str, Any] = {}

    async def _get(self, path: str) -> Any:
        if path not in self._cache:
            self._cache[path] = await self.client.get(path)
        return self._cache[path]

    async def bid(self, bid_id: uuid.UUID) -> dict[str, Any]:
        return dict(await self._get(f"/internal/bids/{bid_id}"))

    async def tender(self, tender_id: uuid.UUID | str) -> dict[str, Any]:
        return dict(await self._get(f"/internal/tenders/{tender_id}"))

    async def bid_deadline_passed(self, bid_id: uuid.UUID) -> bool:
        try:
            bid = await self.bid(bid_id)
            tender = await self.tender(bid["tender_id"])
        except AppError:
            return False
        if tender.get("status") in AFTER_DEADLINE:
            return True
        deadline = tender.get("bid_submission_end")
        if not deadline:
            return False
        try:
            end = datetime.fromisoformat(str(deadline).replace("Z", "+00:00"))
        except ValueError:
            return False
        if end.tzinfo is None:
            end = end.replace(tzinfo=UTC)
        return end <= datetime.now(UTC)


async def resolve_link(
    principal: Principal, rule: KindRule, link_type: str | None, link_id: uuid.UUID | None, lookup: TenderLookup
) -> tuple[str | None, uuid.UUID | None, uuid.UUID | None]:
    """Return (linked_entity_type, linked_entity_id, shared_org_id) after checking ownership."""
    if rule.kind == "avatar":
        return "user", principal.user_id, None
    if rule.kind == "org_document":
        if principal.org_id is None:
            raise bad_request("You need an organisation to upload organisation documents.", "no_organization")
        return "organization", principal.org_id, None
    if link_type is None and link_id is None:
        if rule.link_required:
            raise bad_request(f"A {rule.link_type} link is required for {rule.kind}.", "link_required")
        return None, None, None
    if rule.link_type is None or link_type != rule.link_type or link_id is None:
        raise bad_request(f"{rule.kind} can only be linked to a {rule.link_type or 'nothing'}.", "invalid_link")

    if rule.kind == "tender_document":
        tender = await _fetch(lookup.tender(link_id), "Tender")
        if str(tender.get("buyer_org_id")) != str(principal.org_id) and not principal.has("tender.manage_all"):
            raise forbidden("You can only add documents to your organisation's tenders.")
        return "tender", link_id, None

    bid = await _fetch(lookup.bid(link_id), "Bid")
    if str(bid.get("vendor_org_id")) != str(principal.org_id):
        raise forbidden("You can only add documents to your organisation's bids.")
    if bid.get("status") != "draft":
        raise AppError(409, "bid_locked", "Documents can only be added while the bid is a draft.")
    buyer = bid.get("buyer_org_id")
    return "bid", link_id, uuid.UUID(str(buyer)) if buyer else None


async def _fetch(call: Any, entity: str) -> dict[str, Any]:
    try:
        return dict(await call)
    except AppError as exc:
        if exc.status_code == 404:
            raise bad_request(f"{entity} not found.", "invalid_link") from exc
        raise


async def can_view(principal: Principal, doc: Document, lookup: TenderLookup) -> bool:
    if doc.deleted_at is not None:
        return False
    if doc.visibility == "public" or doc.owner_user_id == principal.user_id:
        return True
    if doc.visibility == "private":
        return principal.is_super_admin
    if doc.owner_org_id is not None and doc.owner_org_id == principal.org_id:
        return True
    if doc.kind == "bid_document":
        if principal.has("bid.view_all"):
            return True
        if (
            doc.shared_org_id is not None
            and doc.shared_org_id == principal.org_id
            and principal.has("bid.view_received")
            and doc.linked_entity_id is not None
        ):
            return await lookup.bid_deadline_passed(doc.linked_entity_id)
        return False
    if doc.kind == "org_document":
        return principal.has("admin.orgs.manage")
    return False


def can_delete(principal: Principal, doc: Document) -> bool:
    return doc.owner_user_id == principal.user_id or principal.is_admin
