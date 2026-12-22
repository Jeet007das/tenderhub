from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError

from .. import crypto
from ..config import get_settings
from ..logic import bus, get_user, login_response, now
from ..models import Invitation, User
from ..schemas import AcceptInviteIn, LoginResponse

router = APIRouter(tags=["invitations"])


class InvitationOut(BaseModel):
    email: str
    full_name: str
    organization_name: str | None
    role_names: list[str]
    expires_at: datetime


async def _open_invitation(session: DbSession, raw: str) -> tuple[Invitation, User]:
    if len(raw) > 200:
        raise AppError(404, "not_found", "This invitation is invalid or has expired.")
    invitation = (
        await session.execute(select(Invitation).where(Invitation.token_hash == crypto.token_hash(raw)))
    ).scalar_one_or_none()
    if (
        invitation is None
        or invitation.accepted_at is not None
        or invitation.revoked_at is not None
        or invitation.expires_at <= now()
    ):
        raise AppError(404, "not_found", "This invitation is invalid or has expired.")
    user = await get_user(session, invitation.user_id)
    if user is None or user.status != "invited":
        raise AppError(404, "not_found", "This invitation is invalid or has expired.")
    return invitation, user


@router.get("/invitations/{token}", response_model=InvitationOut)
async def get_invitation(token: str, session: DbSession) -> InvitationOut:
    invitation, user = await _open_invitation(session, token)
    return InvitationOut(
        email=user.email,
        full_name=user.full_name,
        organization_name=user.organization.name if user.organization else None,
        role_names=[r.name for r in user.roles],
        expires_at=invitation.expires_at,
    )


@router.post("/invitations/{token}/accept", response_model=LoginResponse)
async def accept_invitation(
    token: str, body: AcceptInviteIn, request: Request, response: Response, session: DbSession
) -> LoginResponse:
    invitation, user = await _open_invitation(session, token)
    crypto.enforce_password_policy(body.password, user.email)
    user.full_name = body.full_name
    user.password_hash = crypto.hash_password(body.password)
    user.status = "active"
    user.email_verified_at = now()
    user.last_login_at = now()
    invitation.accepted_at = now()
    result = await login_response(session, user, request, response, get_settings())
    await session.commit()
    await record_audit(
        bus(request),
        action="user.invitation_accepted",
        entity_type="user",
        entity_id=user.id,
        summary="Invitation accepted",
        actor_email=user.email,
        request=request,
    )
    return result
