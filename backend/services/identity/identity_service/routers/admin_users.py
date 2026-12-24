"""User administration and administrator onboarding, with escalation rules (see logic.Actor)."""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.demo import PLATFORM_ORG
from tenderhub_common.errors import conflict, not_found
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import Principal, require_permissions

from .. import crypto
from ..config import get_settings
from ..logic import (
    admin_user_out,
    audit_user_snapshot,
    bus,
    get_user_by_email,
    guard_last_super_admin,
    link,
    load_actor,
    now,
    require_user,
    revoke_user_sessions,
    roles_by_keys,
    session_ended,
)
from ..models import EmailToken, Invitation, Organization, Role, User, user_roles
from ..schemas import (
    AdminUserOut,
    AdminUserPatch,
    InviteAdminIn,
    InviteUserIn,
    MessageOut,
    OrgLookupOut,
    PromoteIn,
)

router = APIRouter(tags=["admin: users"])
CanView = Depends(require_permissions("admin.users.view"))
CanManage = Depends(require_permissions("admin.users.manage"))
CanManageAdmins = Depends(require_permissions("admin.admins.manage"))


async def _reload(session: DbSession, user_id: uuid.UUID) -> User:
    user = await session.get(User, user_id, populate_existing=True)
    assert user is not None
    return user


async def _send_invitation(request: Request, session: DbSession, user: User, inviter: User) -> None:
    settings = get_settings()
    open_invites = await session.execute(
        select(Invitation).where(Invitation.user_id == user.id, Invitation.accepted_at.is_(None))
    )
    for old in open_invites.scalars():
        old.revoked_at = old.revoked_at or now()
    raw = crypto.new_token()
    session.add(
        Invitation(
            user_id=user.id,
            token_hash=crypto.token_hash(raw),
            invited_by_id=inviter.id,
            expires_at=now() + timedelta(hours=settings.invitation_ttl_hours),
        )
    )
    org = await session.get(Organization, user.organization_id) if user.organization_id else None
    await request.app.state.bus.publish(
        "user.invited",
        {
            "user_id": str(user.id),
            "email": user.email,
            "full_name": user.full_name,
            "invite_url": link(settings, "/accept-invite", raw),
            "invited_by_name": inviter.full_name,
            "role_names": [r.name for r in user.roles],
            "organization_name": org.name if org else None,
        },
        actor_id=str(inviter.id),
    )


async def _create_invited_user(
    request: Request,
    session: DbSession,
    actor_user: User,
    email: str,
    full_name: str | None,
    roles: list[Role],
    org_id: uuid.UUID,
) -> User:
    if await get_user_by_email(session, email) is not None:
        raise conflict("A user with this email already exists.", "email_taken")
    user = User(email=email, full_name=full_name or "", organization_id=org_id, status="invited")
    user.roles = roles
    session.add(user)
    await session.flush()
    await _send_invitation(request, session, user, actor_user)
    await session.commit()
    return await _reload(session, user.id)


@router.get("/admin/users", response_model=Page[AdminUserOut], dependencies=[CanView])
async def list_users(
    session: DbSession,
    paging: Pagination,
    q: Annotated[str | None, Query(max_length=100)] = None,
    role: Annotated[str | None, Query(max_length=48)] = None,
    status: Annotated[str | None, Query(max_length=24)] = None,
    org_id: uuid.UUID | None = None,
) -> Page[AdminUserOut]:
    query = select(User)
    if q:
        query = query.where(or_(User.email.icontains(q, autoescape=True), User.full_name.icontains(q, autoescape=True)))
    if role:
        query = query.join(user_roles, user_roles.c.user_id == User.id).join(Role, Role.id == user_roles.c.role_id)
        query = query.where(Role.key == role)
    if status:
        query = query.where(User.status == status)
    if org_id:
        query = query.where(User.organization_id == org_id)
    total = (await session.execute(select(func.count()).select_from(query.subquery()))).scalar_one()
    rows = await session.execute(
        query.order_by(User.created_at.desc(), User.email).offset(paging.offset).limit(paging.page_size)
    )
    return Page[AdminUserOut](
        items=[admin_user_out(u) for u in rows.scalars()], total=total, page=paging.page, page_size=paging.page_size
    )


@router.post("/admin/users/invite", status_code=201, response_model=AdminUserOut)
async def invite_user(
    body: InviteUserIn, request: Request, session: DbSession, principal: Principal = CanManage
) -> AdminUserOut:
    actor = await load_actor(session, principal)
    roles = await roles_by_keys(session, body.role_keys)
    actor.check_assignable(roles)
    if await session.get(Organization, body.organization_id) is None:
        raise not_found("Organisation")
    user = await _create_invited_user(
        request, session, actor.user, body.email, body.full_name, roles, body.organization_id
    )
    await record_audit(
        bus(request),
        principal=principal,
        action="user.invited",
        entity_type="user",
        entity_id=user.id,
        summary=f"Invited {user.email} as {', '.join(r.name for r in roles)}",
        after=audit_user_snapshot(user),
        request=request,
    )
    return admin_user_out(user)


@router.get("/admin/users/{user_id}", response_model=AdminUserOut, dependencies=[CanView])
async def get_user_admin(user_id: uuid.UUID, session: DbSession) -> AdminUserOut:
    return admin_user_out(await require_user(session, user_id))


@router.patch("/admin/users/{user_id}", response_model=AdminUserOut)
async def patch_user(
    user_id: uuid.UUID, body: AdminUserPatch, request: Request, session: DbSession, principal: Principal = CanManage
) -> AdminUserOut:
    actor = await load_actor(session, principal)
    target = await require_user(session, user_id)
    actor.check_manages(target)
    before = audit_user_snapshot(target)
    changes = body.model_dump(exclude_unset=True)
    ended = False

    if "role_keys" in changes and body.role_keys is not None:
        roles = await roles_by_keys(session, body.role_keys)
        actor.check_assignable(roles)
        losing_super = "super_admin" in target.role_keys and "super_admin" not in body.role_keys
        await guard_last_super_admin(session, target, losing_super=losing_super)
        target.roles = roles
    if "status" in changes and body.status is not None and body.status != target.status:
        if body.status == "suspended":
            await guard_last_super_admin(session, target, losing_super=True)
            target.status = "suspended"
            await revoke_user_sessions(session, target.id)
            ended = True
        else:
            if target.password_hash is None:
                raise conflict("This user hasn't accepted their invitation yet.", "invitation_pending")
            target.status = "active"
            target.email_verified_at = target.email_verified_at or now()
    if "organization_id" in changes and body.organization_id is not None:
        if await session.get(Organization, body.organization_id) is None:
            raise not_found("Organisation")
        target.organization_id = body.organization_id
    if body.full_name is not None:
        target.full_name = body.full_name
    await session.commit()
    if ended:
        await session_ended(request, target.id, None, "suspended")
    target = await _reload(session, target.id)
    await record_audit(
        bus(request),
        principal=principal,
        action="user.updated",
        entity_type="user",
        entity_id=target.id,
        summary=f"Updated user {target.email}",
        before=before,
        after=audit_user_snapshot(target),
        request=request,
    )
    return admin_user_out(target)


@router.post("/admin/users/{user_id}/resend-invite", response_model=MessageOut)
async def resend_invite(
    user_id: uuid.UUID, request: Request, session: DbSession, principal: Principal = CanManage
) -> MessageOut:
    actor = await load_actor(session, principal)
    target = await require_user(session, user_id)
    actor.check_manages(target)
    if target.status != "invited":
        raise conflict("This user has already accepted their invitation.", "not_invited")
    await _send_invitation(request, session, target, actor.user)
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="user.invite_resent",
        entity_type="user",
        entity_id=target.id,
        summary=f"Resent invitation to {target.email}",
        request=request,
    )
    return MessageOut(message=f"Invitation sent again to {target.email}.")


@router.post("/admin/users/{user_id}/send-password-reset", response_model=MessageOut)
async def send_password_reset(
    user_id: uuid.UUID, request: Request, session: DbSession, principal: Principal = CanManage
) -> MessageOut:
    settings = get_settings()
    actor = await load_actor(session, principal)
    target = await require_user(session, user_id)
    actor.check_manages(target)
    if target.status not in {"active", "pending_verification"}:
        raise conflict("Password resets are only for active accounts.", "not_active")
    raw = crypto.new_token()
    session.add(
        EmailToken(
            user_id=target.id,
            purpose="reset",
            token_hash=crypto.token_hash(raw),
            expires_at=now() + timedelta(minutes=settings.reset_token_ttl_minutes),
        )
    )
    await request.app.state.bus.publish(
        "user.password_reset_requested",
        {
            "user_id": str(target.id),
            "email": target.email,
            "full_name": target.full_name,
            "reset_url": link(settings, "/reset-password", raw),
        },
        actor_id=str(actor.user.id),
    )
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="user.password_reset_sent",
        entity_type="user",
        entity_id=target.id,
        summary=f"Sent a password reset link to {target.email}",
        request=request,
    )
    return MessageOut(message=f"Password reset link sent to {target.email}.")


# ---- administrators ------------------------------------------------------------------------------
ADMIN_ROLE_KEYS = ("admin", "super_admin")


@router.get("/admin/admins", response_model=list[AdminUserOut], dependencies=[CanManageAdmins])
async def list_admins(session: DbSession) -> list[AdminUserOut]:
    rows = await session.execute(
        select(User)
        .join(user_roles, user_roles.c.user_id == User.id)
        .join(Role, Role.id == user_roles.c.role_id)
        .where(Role.key.in_(ADMIN_ROLE_KEYS))
        .distinct()
        .order_by(User.email)
    )
    return [admin_user_out(u) for u in rows.scalars()]


@router.post("/admin/admins/invite", status_code=201, response_model=AdminUserOut)
async def invite_admin(
    body: InviteAdminIn, request: Request, session: DbSession, principal: Principal = CanManageAdmins
) -> AdminUserOut:
    actor = await load_actor(session, principal)
    roles = await roles_by_keys(session, [body.role_key])
    actor.check_assignable(roles)
    user = await _create_invited_user(request, session, actor.user, body.email, body.full_name, roles, PLATFORM_ORG.id)
    await record_audit(
        bus(request),
        principal=principal,
        action="admin.invited",
        entity_type="user",
        entity_id=user.id,
        summary=f"Invited {user.email} as {roles[0].name}",
        after=audit_user_snapshot(user),
        request=request,
    )
    return admin_user_out(user)


@router.post("/admin/admins/{user_id}/promote", response_model=AdminUserOut)
async def promote(
    user_id: uuid.UUID, body: PromoteIn, request: Request, session: DbSession, principal: Principal = CanManageAdmins
) -> AdminUserOut:
    actor = await load_actor(session, principal)
    target = await require_user(session, user_id)
    actor.check_manages(target)
    roles = await roles_by_keys(session, [body.role_key])
    actor.check_assignable(roles)
    if target.status == "suspended":
        raise conflict("Reactivate this user before making them an administrator.", "suspended")
    before = audit_user_snapshot(target)
    if body.role_key not in target.role_keys:
        target.roles = [*target.roles, roles[0]]
    await session.commit()
    target = await _reload(session, target.id)
    await record_audit(
        bus(request),
        principal=principal,
        action="admin.promoted",
        entity_type="user",
        entity_id=target.id,
        summary=f"Made {target.email} a {roles[0].name}",
        before=before,
        after=audit_user_snapshot(target),
        request=request,
    )
    return admin_user_out(target)


@router.delete("/admin/admins/{user_id}", response_model=AdminUserOut)
async def revoke_admin(
    user_id: uuid.UUID, request: Request, session: DbSession, principal: Principal = CanManageAdmins
) -> AdminUserOut:
    actor = await load_actor(session, principal)
    target = await require_user(session, user_id)
    actor.check_manages(target)
    if not set(ADMIN_ROLE_KEYS) & target.role_keys:
        raise conflict("This user is not an administrator.", "not_admin")
    await guard_last_super_admin(session, target, losing_super=True)
    before = audit_user_snapshot(target)
    remaining = [r for r in target.roles if r.key not in ADMIN_ROLE_KEYS]
    if not remaining:
        remaining = await roles_by_keys(session, ["viewer"])
    target.roles = remaining
    await revoke_user_sessions(session, target.id)
    await session.commit()
    await session_ended(request, target.id, None, "admin_revoked")
    target = await _reload(session, target.id)
    await record_audit(
        bus(request),
        principal=principal,
        action="admin.revoked",
        entity_type="user",
        entity_id=target.id,
        summary=f"Removed administrator access from {target.email}",
        before=before,
        after=audit_user_snapshot(target),
        request=request,
    )
    return admin_user_out(target)


@router.get("/organizations/lookup", response_model=list[OrgLookupOut], dependencies=[CanManage])
async def lookup_organizations(
    session: DbSession,
    q: Annotated[str | None, Query(max_length=100)] = None,
    type: Annotated[str | None, Query(max_length=16)] = None,
) -> list[OrgLookupOut]:
    query = select(Organization)
    if q:
        query = query.where(Organization.name.icontains(q, autoescape=True))
    if type:
        query = query.where(Organization.type == type)
    rows = await session.execute(query.order_by(Organization.name).limit(20))
    return [OrgLookupOut(id=o.id, name=o.name, type=o.type, state_code=o.state_code) for o in rows.scalars()]
