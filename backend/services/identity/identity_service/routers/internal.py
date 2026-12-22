"""Service-to-service routes. Need X-Internal-Token; the gateway never forwards /internal."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.security import require_internal

from .. import crypto
from ..config import get_settings
from ..logic import all_features, get_user, member_counts, now, org_out, principal_for
from ..models import ApiToken, Organization, User
from ..schemas import BatchIn, ExchangeOut, InternalUser, MemberOut, OrganizationOut, TokenIn

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(require_internal)])


def _internal(user: User) -> InternalUser:
    return InternalUser(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        status=user.status,
        organization_id=user.organization_id,
        role_keys=sorted(user.role_keys),
    )


@router.get("/users/{user_id}", response_model=InternalUser)
async def internal_user(user_id: uuid.UUID, session: DbSession) -> InternalUser:
    user = await get_user(session, user_id)
    if user is None:
        raise not_found("User")
    return _internal(user)


@router.post("/users/batch", response_model=list[InternalUser])
async def internal_users_batch(body: BatchIn, session: DbSession) -> list[InternalUser]:
    if not body.ids:
        return []
    rows = await session.execute(select(User).where(User.id.in_(body.ids)))
    return [_internal(u) for u in rows.scalars()]


@router.get("/organizations/{org_id}", response_model=OrganizationOut)
async def internal_org(org_id: uuid.UUID, session: DbSession) -> OrganizationOut:
    org = await session.get(Organization, org_id)
    if org is None:
        raise not_found("Organisation")
    counts = await member_counts(session, [org.id])
    return org_out(org, counts.get(org.id, 0))


@router.get("/organizations/{org_id}/members", response_model=list[MemberOut])
async def internal_org_members(
    org_id: uuid.UUID, session: DbSession, permission: Annotated[str | None, Query(max_length=64)] = None
) -> list[MemberOut]:
    rows = await session.execute(
        select(User).where(User.organization_id == org_id, User.status == "active").order_by(User.email)
    )
    return [
        MemberOut(id=u.id, email=u.email, full_name=u.full_name)
        for u in rows.scalars()
        if permission is None or permission in u.permission_codes
    ]


@router.post("/tokens/exchange", response_model=ExchangeOut)
async def exchange_token(body: TokenIn, request: Request, session: DbSession) -> ExchangeOut:
    invalid = AppError(401, "invalid_token", "This API token is invalid, expired or revoked.")
    if not body.token.startswith(crypto.API_TOKEN_PREFIX):
        raise invalid
    token = (
        await session.execute(select(ApiToken).where(ApiToken.token_hash == crypto.token_hash(body.token)))
    ).scalar_one_or_none()
    if token is None or token.revoked_at is not None or token.expires_at <= now():
        raise invalid
    user = await get_user(session, token.user_id)
    if user is None or user.status != "active" or "mcp.use" not in user.permission_codes:
        raise invalid
    features = {f.key: f for f in await all_features(session)}
    mcp = features.get("mcp_access")
    if mcp is not None and (
        not mcp.enabled
        or (mcp.role_keys and not (set(mcp.role_keys) & user.role_keys) and "super_admin" not in user.role_keys)
    ):
        raise AppError(403, "feature_disabled", "API tokens and MCP are turned off by your administrator.")
    token.last_used_at = now()
    await session.commit()
    access, ttl = request.app.state.signer.sign(
        principal_for(user, via="api_token"), ttl_seconds=get_settings().api_token_exchange_ttl_seconds
    )
    return ExchangeOut(access_token=access, expires_in=ttl, user_id=user.id)


@router.get("/features")
async def internal_features(session: DbSession) -> dict[str, dict[str, object]]:
    return {f.key: {"enabled": f.enabled, "roles": list(f.role_keys or [])} for f in await all_features(session)}
