"""Shared dependencies: permission + feature checks, the event bus and audit helper."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import Request
from tenderhub_common.audit import record_audit
from tenderhub_common.errors import AppError
from tenderhub_common.events import EventBus
from tenderhub_common.security import CurrentUser, Principal


def access(*perms: str, feature: str | None = None, any_of: bool = False) -> Callable[..., Awaitable[Principal]]:
    """The caller must hold the permissions (all, or one with any_of) and the feature must be on for them."""

    async def dependency(request: Request, principal: CurrentUser) -> Principal:
        if perms:
            allowed = principal.has_any(*perms) if any_of else principal.has(*perms)
            if not allowed:
                raise AppError(403, "forbidden", "You don't have permission to do that.", {"required": list(perms)})
        if feature and not await request.app.state.features.allows(feature, principal):
            raise AppError(
                403, "feature_disabled", "This feature is turned off by your administrator.", {"feature": feature}
            )
        return principal

    return dependency


def bus(request: Request) -> EventBus:
    return request.app.state.bus  # type: ignore[no-any-return]


async def emit(request: Request, event_type: str, payload: dict[str, Any], principal: Principal | None) -> None:
    await bus(request).publish_safe(event_type, payload, actor_id=str(principal.user_id) if principal else None)


async def audit(
    request: Request,
    principal: Principal,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | str,
    summary: str,
    *,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
) -> None:
    await record_audit(
        bus(request),
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary,
        principal=principal,
        before=before,
        after=after,
        request=request,
    )


async def feature_on(request: Request, key: str, principal: Principal | None) -> bool:
    return bool(await request.app.state.features.allows(key, principal))


async def feature_strictly_on(request: Request, key: str) -> bool:
    """For off-by-default flags (separation_of_duties): on only if identity explicitly enabled it."""
    state = (await request.app.state.features.snapshot()).get(key)
    return bool(state is not None and state.enabled)
