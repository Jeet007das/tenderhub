"""Audit trail: services publish audit.recorded; the notification service stores it."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import Request

from .events import EventBus
from .security import Principal, client_ip


async def record_audit(
    bus: EventBus,
    *,
    action: str,
    entity_type: str,
    entity_id: str | UUID | None,
    summary: str,
    principal: Principal | None = None,
    actor_email: str | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    request: Request | None = None,
) -> None:
    """action examples: user.invited, role.updated, tender.published, bid.submitted, feature.toggled.

    Never pass secrets (passwords, tokens) in before/after.
    """
    actor_id = str(principal.user_id) if principal else None
    payload = {
        "actor_id": actor_id,
        "actor_email": principal.email if principal else actor_email,
        "actor_org_id": str(principal.org_id) if principal and principal.org_id else None,
        "action": action,
        "entity_type": entity_type,
        "entity_id": str(entity_id) if entity_id is not None else None,
        "summary": summary[:500],
        "before": before,
        "after": after,
        "ip": client_ip(request) if request else None,
        "user_agent": (request.headers.get("user-agent", "")[:200] if request else None),
    }
    await bus.publish_safe("audit.recorded", payload, actor_id=actor_id)
