"""Personal API tokens for the MCP server (th_pat_...). The secret is shown once."""

from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.features import require_feature
from tenderhub_common.security import Principal, require_permissions

from .. import crypto
from ..config import get_settings
from ..logic import bus, now
from ..models import ApiToken
from ..schemas import ApiTokenCreate, ApiTokenCreated, ApiTokenOut

router = APIRouter(
    tags=["api tokens"], dependencies=[Depends(require_feature("mcp_access")), Depends(require_permissions("mcp.use"))]
)
Caller = Depends(require_permissions("mcp.use"))


def _out(token: ApiToken) -> ApiTokenOut:
    return ApiTokenOut(
        id=token.id,
        name=token.name,
        prefix=token.prefix,
        created_at=token.created_at,
        last_used_at=token.last_used_at,
        expires_at=token.expires_at,
    )


def _active(user_id: uuid.UUID):  # type: ignore[no-untyped-def]
    return (ApiToken.user_id == user_id, ApiToken.revoked_at.is_(None), ApiToken.expires_at > now())


@router.get("/tokens", response_model=list[ApiTokenOut])
async def list_tokens(session: DbSession, principal: Principal = Caller) -> list[ApiTokenOut]:
    rows = await session.execute(
        select(ApiToken).where(*_active(principal.user_id)).order_by(ApiToken.created_at.desc())
    )
    return [_out(t) for t in rows.scalars()]


@router.post("/tokens", status_code=201, response_model=ApiTokenCreated)
async def create_token(
    body: ApiTokenCreate, request: Request, session: DbSession, principal: Principal = Caller
) -> ApiTokenCreated:
    count = (
        await session.execute(select(func.count()).select_from(ApiToken).where(*_active(principal.user_id)))
    ).scalar_one()
    if count >= get_settings().max_api_tokens_per_user:
        raise AppError(409, "token_limit", "You have too many active tokens. Revoke one first.")
    raw = crypto.new_api_token()
    token = ApiToken(
        user_id=principal.user_id,
        name=body.name,
        prefix=raw[:12],
        token_hash=crypto.token_hash(raw),
        expires_at=now() + timedelta(days=body.expires_in_days),
    )
    session.add(token)
    await session.commit()
    await session.refresh(token)
    await record_audit(
        bus(request),
        principal=principal,
        action="api_token.created",
        entity_type="api_token",
        entity_id=token.id,
        summary=f"Created API token '{token.name}' ({token.prefix}…)",
        request=request,
    )
    return ApiTokenCreated(**_out(token).model_dump(), token=raw)


@router.delete("/tokens/{token_id}", status_code=204)
async def revoke_token(
    token_id: uuid.UUID, request: Request, session: DbSession, principal: Principal = Caller
) -> Response:
    token = await session.get(ApiToken, token_id)
    if token is None or token.user_id != principal.user_id or token.revoked_at is not None:
        raise not_found("Token")
    token.revoked_at = now()
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="api_token.revoked",
        entity_type="api_token",
        entity_id=token.id,
        summary=f"Revoked API token '{token.name}' ({token.prefix}…)",
        request=request,
    )
    return Response(status_code=204)
