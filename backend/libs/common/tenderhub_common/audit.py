"""Audit trail: services publish audit.recorded; the notification service stores it."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import Request

from . import agent_ticket
from .events import EventBus
from .security import Principal, client_ip


def agent_run_of(request: Request | None, principal: Principal | None) -> str | None:
    """The UI agent run that made this request, when it carries a valid ticket for this user."""
    if request is None or principal is None:
        return None
    ticket = request.headers.get(agent_ticket.HEADER, "")
    if not ticket:
        return None
    settings = getattr(request.app.state, "settings", None)
    token = getattr(settings, "internal_service_token", None)
    if token is None:
        return None
    claims = agent_ticket.verify(token.get_secret_value(), ticket, user_id=str(principal.user_id))
    return str(claims["r"]) if claims else None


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
    agent_run = agent_run_of(request, principal)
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
        "via": "ui_agent" if agent_run else None,
        "agent_run_id": agent_run,
    }
    await bus.publish_safe("audit.recorded", payload, actor_id=actor_id)
