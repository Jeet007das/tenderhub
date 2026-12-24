"""The signed-in user: profile, password, navigation, sessions, own organisation."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from tenderhub_common.audit import record_audit
from tenderhub_common.catalog import LOCKOUT_PROTECTED_MENUS, MENU_GROUPS
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.reference import DOMAIN_BY_KEY, STATE_BY_CODE
from tenderhub_common.security import CurrentUser, Principal, client_ip, require_permissions

from .. import crypto
from ..logic import (
    all_features,
    bus,
    effective_features,
    get_user,
    me_out,
    member_counts,
    now,
    org_out,
    revoke_family,
    session_ended,
)
from ..models import MenuItem, Organization, RefreshToken, User
from ..schemas import (
    ChangePasswordIn,
    MeOut,
    MePatch,
    MessageOut,
    NavGroup,
    NavigationOut,
    NavItem,
    OrganizationFields,
    OrganizationOut,
    SessionOut,
)

router = APIRouter(tags=["me"])


async def current_user(session: DbSession, principal: CurrentUser) -> User:
    user = await get_user(session, principal.user_id)
    if user is None or user.status != "active":
        raise AppError(401, "unauthorized", "Your account is not active.")
    return user


@router.get("/me", response_model=MeOut)
async def get_me(session: DbSession, principal: CurrentUser) -> MeOut:
    user = await current_user(session, principal)
    return me_out(user, await all_features(session))


@router.patch("/me", response_model=MeOut)
async def patch_me(body: MePatch, request: Request, session: DbSession, principal: CurrentUser) -> MeOut:
    user = await current_user(session, principal)
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(user, field, value)
    await session.commit()
    await session.refresh(user)
    await record_audit(
        bus(request),
        principal=principal,
        action="user.profile_updated",
        entity_type="user",
        entity_id=user.id,
        summary="Updated own profile",
        after={k: str(v) if isinstance(v, uuid.UUID) else v for k, v in changes.items() if k != "phone"},
        request=request,
    )
    return me_out(user, await all_features(session))


@router.post("/me/change-password", response_model=MessageOut)
async def change_password(
    body: ChangePasswordIn, request: Request, session: DbSession, principal: CurrentUser
) -> MessageOut:
    user = await current_user(session, principal)
    if not crypto.verify_password(user.password_hash, body.current_password):
        raise AppError(400, "invalid_credentials", "Your current password is incorrect.")
    crypto.enforce_password_policy(body.new_password, user.email, "new_password")
    user.password_hash = crypto.hash_password(body.new_password)
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="user.password_changed",
        entity_type="user",
        entity_id=user.id,
        summary="Changed own password",
        request=request,
    )
    return MessageOut(message="Your password has been changed.")


@router.get("/me/navigation", response_model=NavigationOut)
async def navigation(session: DbSession, principal: CurrentUser) -> NavigationOut:
    user = await current_user(session, principal)
    roles = user.role_keys
    perms = user.permission_codes
    is_super = "super_admin" in roles
    features = effective_features(await all_features(session), roles, is_super)
    items = (await session.execute(select(MenuItem).order_by(MenuItem.sort_order, MenuItem.key))).scalars()
    grouped: dict[str, list[NavItem]] = {key: [] for key, _ in MENU_GROUPS}
    for item in items:
        protected = is_super and item.key in LOCKOUT_PROTECTED_MENUS
        if not protected:
            if not item.is_visible:
                continue
            if item.permission and item.permission not in perms:
                continue
            if item.feature and not features.get(item.feature, True):
                continue
            if item.role_keys and not (set(item.role_keys) & roles):
                continue
        grouped.setdefault(item.menu_group, []).append(
            NavItem(key=item.key, label=item.label, icon=item.icon, path=item.path)
        )
    labels = dict(MENU_GROUPS)
    return NavigationOut(
        groups=[
            NavGroup(key=key, label=labels.get(key, key.title()), items=entries)
            for key, entries in grouped.items()
            if entries
        ]
    )


@router.get("/me/sessions", response_model=list[SessionOut])
async def sessions(request: Request, session: DbSession, principal: CurrentUser) -> list[SessionOut]:
    rows = (
        await session.execute(
            select(RefreshToken)
            .where(
                RefreshToken.user_id == principal.user_id,
                RefreshToken.revoked_at.is_(None),
                RefreshToken.expires_at > now(),
            )
            .order_by(RefreshToken.last_used_at.desc().nulls_last())
        )
    ).scalars()
    agent = request.headers.get("user-agent", "")[:200] or None
    ip = client_ip(request) or None
    result: list[SessionOut] = []
    marked = False
    for token in rows:
        current = not marked and token.user_agent == agent and token.ip == ip
        marked = marked or current
        result.append(
            SessionOut(
                id=token.family_id,
                user_agent=token.user_agent,
                ip=token.ip,
                created_at=token.family_started_at,
                last_used_at=token.last_used_at,
                current=current,
            )
        )
    return result


@router.delete("/me/sessions/{session_id}", status_code=204)
async def revoke_session(
    session_id: uuid.UUID, request: Request, session: DbSession, principal: CurrentUser
) -> Response:
    owned = (
        await session.execute(
            select(RefreshToken.id).where(
                RefreshToken.family_id == session_id, RefreshToken.user_id == principal.user_id
            )
        )
    ).first()
    if owned is None:
        raise not_found("Session")
    await revoke_family(session, session_id)
    await session.commit()
    await session_ended(request, principal.user_id, session_id, "revoked")
    await record_audit(
        bus(request),
        principal=principal,
        action="auth.session_revoked",
        entity_type="user",
        entity_id=principal.user_id,
        summary="Signed out a session",
        request=request,
    )
    return Response(status_code=204)


@router.get("/me/organization", response_model=OrganizationOut)
async def my_organization(session: DbSession, principal: CurrentUser) -> OrganizationOut:
    user = await current_user(session, principal)
    if user.organization is None:
        raise not_found("Organisation")
    counts = await member_counts(session, [user.organization.id])
    return org_out(user.organization, counts.get(user.organization.id, 0))


def validate_org_fields(fields: dict[str, object]) -> None:
    errors = []
    state = fields.get("state_code")
    if state is not None and state not in STATE_BY_CODE:
        errors.append({"loc": ["body", "state_code"], "msg": "unknown state", "type": "value_error"})
    for code in fields.get("states_served") or []:  # type: ignore[attr-defined]
        if code not in STATE_BY_CODE:
            errors.append({"loc": ["body", "states_served"], "msg": f"unknown state {code}", "type": "value_error"})
    for key in fields.get("domains") or []:  # type: ignore[attr-defined]
        if key not in DOMAIN_BY_KEY:
            errors.append({"loc": ["body", "domains"], "msg": f"unknown domain {key}", "type": "value_error"})
    if errors:
        raise AppError(422, "validation_error", "Some fields are invalid.", errors)


@router.patch("/me/organization", response_model=OrganizationOut)
async def patch_my_organization(
    body: OrganizationFields,
    request: Request,
    session: DbSession,
    principal: Principal = Depends(require_permissions("bid.submit", "tender.create", any_of=True)),
) -> OrganizationOut:
    user = await current_user(session, principal)
    org = user.organization
    if org is None:
        raise not_found("Organisation")
    if org.type == "platform":
        raise AppError(403, "forbidden", "The platform organisation is managed by administrators.")
    changes = body.model_dump(exclude_unset=True)
    validate_org_fields(changes)
    before = {k: getattr(org, k) for k in changes}
    for field, value in changes.items():
        setattr(org, field, value)
    await session.commit()
    await session.refresh(org)
    await record_audit(
        bus(request),
        principal=principal,
        action="organization.updated",
        entity_type="organization",
        entity_id=org.id,
        summary=f"Updated organisation profile: {org.name}",
        before=before,
        after=changes,
        request=request,
    )
    org_obj = await session.get(Organization, org.id)
    assert org_obj is not None
    counts = await member_counts(session, [org.id])
    return org_out(org_obj, counts.get(org.id, 0))
