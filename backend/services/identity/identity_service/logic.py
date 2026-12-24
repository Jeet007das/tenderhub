"""Shared identity logic: principals, login responses, feature mirroring, escalation rules."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import Request, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from tenderhub_common.errors import AppError, forbidden, not_found
from tenderhub_common.events import EventBus
from tenderhub_common.features import FeatureGate, FeatureState
from tenderhub_common.security import Principal, TokenSigner, client_ip

from . import crypto
from .config import Settings
from .models import Feature, Organization, RefreshToken, Role, User
from .schemas import (
    AdminUserOut,
    LoginResponse,
    MeOut,
    OrganizationOut,
    OrgBrief,
    OrgMini,
    RoleBrief,
)


def now() -> datetime:
    return datetime.now(UTC)


# ---- loading -------------------------------------------------------------------------------------
async def get_user(session: AsyncSession, user_id: uuid.UUID) -> User | None:
    return await session.get(User, user_id)


async def get_user_by_email(session: AsyncSession, email: str) -> User | None:
    return (await session.execute(select(User).where(User.email == email.strip().lower()))).scalar_one_or_none()


async def roles_by_keys(session: AsyncSession, keys: list[str] | set[str]) -> list[Role]:
    wanted = set(keys)
    if not wanted:
        return []
    roles = list((await session.execute(select(Role).where(Role.key.in_(wanted)))).scalars())
    missing = wanted - {r.key for r in roles}
    if missing:
        raise AppError(422, "unknown_role", "Unknown role: " + ", ".join(sorted(missing)), {"roles": sorted(missing)})
    return roles


async def all_features(session: AsyncSession) -> list[Feature]:
    return list((await session.execute(select(Feature).order_by(Feature.module, Feature.key))).scalars())


def effective_features(features: list[Feature], role_keys: set[str], is_super_admin: bool) -> dict[str, bool]:
    result: dict[str, bool] = {}
    for f in features:
        if not f.enabled:
            result[f.key] = False
        elif not f.role_keys or is_super_admin:
            result[f.key] = True
        else:
            result[f.key] = bool(set(f.role_keys) & role_keys)
    return result


def principal_for(user: User, *, via: str = "session", session_id: str = "") -> Principal:
    org = user.organization
    return Principal(
        user_id=user.id,
        email=user.email,
        name=user.full_name,
        org_id=org.id if org else None,
        org_type=org.type if org else None,
        org_name=org.name if org else None,
        roles=frozenset(user.role_keys),
        permissions=frozenset(user.permission_codes),
        via=via,
        session_id=session_id,
    )


def role_briefs(user: User) -> list[RoleBrief]:
    return [RoleBrief(key=r.key, name=r.name) for r in sorted(user.roles, key=lambda r: -r.level)]


def me_out(user: User, features: list[Feature]) -> MeOut:
    org = user.organization
    is_super = "super_admin" in user.role_keys
    return MeOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        designation=user.designation,
        avatar_document_id=user.avatar_document_id,
        status=user.status,
        email_verified=user.email_verified_at is not None,
        organization=OrgBrief(id=org.id, name=org.name, type=org.type, state_code=org.state_code, is_demo=org.is_demo)
        if org
        else None,
        roles=role_briefs(user),
        permissions=sorted(user.permission_codes),
        features=effective_features(features, user.role_keys, is_super),
        is_super_admin=is_super,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


def admin_user_out(user: User) -> AdminUserOut:
    org = user.organization
    return AdminUserOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        status=user.status,
        roles=role_briefs(user),
        organization=OrgMini(id=org.id, name=org.name, type=org.type) if org else None,
        designation=user.designation,
        avatar_document_id=user.avatar_document_id,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
    )


async def member_counts(session: AsyncSession, org_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not org_ids:
        return {}
    rows = await session.execute(
        select(User.organization_id, func.count())
        .where(User.organization_id.in_(org_ids))
        .group_by(User.organization_id)
    )
    return {org_id: count for org_id, count in rows.all() if org_id is not None}


def org_out(org: Organization, member_count: int = 0) -> OrganizationOut:
    return OrganizationOut(
        id=org.id,
        name=org.name,
        type=org.type,
        state_code=org.state_code,
        city=org.city,
        address=org.address,
        gstin=org.gstin,
        pan=org.pan,
        udyam_number=org.udyam_number,
        domains=list(org.domains or []),
        states_served=list(org.states_served or []),
        turnover_cr=org.turnover_cr,
        msme=org.msme,
        startup=org.startup,
        is_demo=org.is_demo,
        member_count=member_count,
        created_at=org.created_at,
    )


# ---- features mirror -----------------------------------------------------------------------------
async def mirror_features(session: AsyncSession, gate: FeatureGate) -> None:
    features = await all_features(session)
    await gate.publish({f.key: FeatureState(f.enabled, tuple(f.role_keys or ())) for f in features})


# ---- tokens and login ----------------------------------------------------------------------------
def signer(request: Request) -> TokenSigner:
    return request.app.state.signer  # type: ignore[no-any-return]


def set_refresh_cookie(response: Response, settings: Settings, token: str) -> None:
    response.set_cookie(
        settings.refresh_cookie_name,
        token,
        max_age=settings.refresh_token_ttl_days * 86400,
        path=settings.refresh_cookie_path,
        httponly=True,
        secure=settings.app_env == "prod",
        samesite="strict",
    )


def clear_refresh_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        settings.refresh_cookie_name,
        path=settings.refresh_cookie_path,
        httponly=True,
        secure=settings.app_env == "prod",
        samesite="strict",
    )


async def create_refresh_token(
    session: AsyncSession,
    user: User,
    request: Request,
    settings: Settings,
    *,
    family_id: uuid.UUID | None = None,
    family_started_at: datetime | None = None,
) -> tuple[RefreshToken, str]:
    raw = crypto.new_token(48)
    record = RefreshToken(
        user_id=user.id,
        family_id=family_id or uuid.uuid4(),
        token_hash=crypto.token_hash(raw),
        user_agent=request.headers.get("user-agent", "")[:200] or None,
        ip=client_ip(request) or None,
        last_used_at=now(),
        expires_at=now() + timedelta(days=settings.refresh_token_ttl_days),
        family_started_at=family_started_at or now(),
    )
    session.add(record)
    await session.flush()
    return record, raw


async def login_response(
    session: AsyncSession,
    user: User,
    request: Request,
    response: Response,
    settings: Settings,
    *,
    issue_refresh: bool = True,
    sid: uuid.UUID | None = None,
) -> LoginResponse:
    """`sid` is the login session (the refresh-token family); a new login starts one."""
    if issue_refresh:
        record, raw = await create_refresh_token(session, user, request, settings)
        set_refresh_cookie(response, settings, raw)
        sid = record.family_id
    token, ttl = signer(request).sign(principal_for(user, session_id=str(sid) if sid else ""))
    features = await all_features(session)
    return LoginResponse(
        access_token=token,
        expires_in=ttl,
        user=me_out(user, features),
        idle_timeout_seconds=max(settings.session_idle_minutes, 0) * 60,
    )


async def revoke_user_sessions(session: AsyncSession, user_id: uuid.UUID) -> None:
    tokens = await session.execute(
        select(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
    )
    for token in tokens.scalars():
        token.revoked_at = now()


async def revoke_family(session: AsyncSession, family_id: uuid.UUID) -> None:
    tokens = await session.execute(
        select(RefreshToken).where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
    )
    for token in tokens.scalars():
        token.revoked_at = now()


# ---- events --------------------------------------------------------------------------------------
def bus(request: Request) -> EventBus:
    return request.app.state.bus  # type: ignore[no-any-return]


async def session_ended(request: Request, user_id: uuid.UUID, sid: uuid.UUID | None, reason: str) -> None:
    """Tell other services a login session ended (sid None: all of the user's sessions). The AI service stops
    any UI agent run that belongs to it."""
    await bus(request).publish_safe(
        "auth.session_ended",
        {"user_id": str(user_id), "sid": str(sid) if sid else None, "reason": reason},
        actor_id=str(user_id),
    )


def link(settings: Settings, path: str, token: str) -> str:
    return f"{settings.app_base_url.rstrip('/')}{path}?token={token}"


# ---- escalation ----------------------------------------------------------------------------------
@dataclass
class Actor:
    """The caller re-read from the database, so a just-demoted admin can't keep using a fresh token."""

    user: User
    principal: Principal

    @property
    def is_super_admin(self) -> bool:
        return "super_admin" in self.user.role_keys

    @property
    def level(self) -> int:
        return self.user.max_level

    @property
    def permissions(self) -> set[str]:
        return self.user.permission_codes

    def can_assign(self, role: Role) -> bool:
        if self.is_super_admin:
            return True
        return role.level < self.level and role.permission_codes <= self.permissions

    def check_assignable(self, roles: list[Role]) -> None:
        blocked = [r.key for r in roles if not self.can_assign(r)]
        if blocked:
            raise forbidden("You can't assign these roles: " + ", ".join(sorted(blocked)) + ".")
        if any(r.key in {"admin", "super_admin"} for r in roles) and "admin.admins.manage" not in self.permissions:
            raise forbidden("Only administrators who manage admins can assign admin roles.")

    def check_manages(self, target: User) -> None:
        if target.id == self.user.id:
            raise forbidden("You can't change your own roles or status.")
        if self.is_super_admin:
            return
        if target.max_level >= self.level:
            raise forbidden("You can't manage a user at or above your own level.")

    def check_grants(self, permissions: set[str]) -> None:
        if self.is_super_admin:
            return
        extra = permissions - self.permissions
        if extra:
            raise forbidden("You can't grant permissions you don't hold: " + ", ".join(sorted(extra)) + ".")


async def load_actor(session: AsyncSession, principal: Principal) -> Actor:
    user = await get_user(session, principal.user_id)
    if user is None or user.status != "active":
        raise AppError(401, "unauthorized", "Your account is not active.")
    return Actor(user=user, principal=principal)


async def active_super_admin_count(session: AsyncSession) -> int:
    role = (await session.execute(select(Role).where(Role.key == "super_admin"))).scalar_one_or_none()
    if role is None:
        return 0
    from .models import user_roles

    count = await session.execute(
        select(func.count())
        .select_from(User)
        .join(user_roles, user_roles.c.user_id == User.id)
        .where(user_roles.c.role_id == role.id, User.status == "active")
    )
    return int(count.scalar_one())


async def guard_last_super_admin(session: AsyncSession, target: User, *, losing_super: bool) -> None:
    if not losing_super or "super_admin" not in target.role_keys or target.status != "active":
        return
    if await active_super_admin_count(session) <= 1:
        raise AppError(409, "last_super_admin", "The last active super administrator can't be removed or suspended.")


async def require_user(session: AsyncSession, user_id: uuid.UUID) -> User:
    user = await get_user(session, user_id)
    if user is None:
        raise not_found("User")
    return user


def audit_user_snapshot(user: User) -> dict[str, Any]:
    return {
        "status": user.status,
        "roles": sorted(user.role_keys),
        "organization_id": str(user.organization_id) if user.organization_id else None,
        "full_name": user.full_name,
    }
