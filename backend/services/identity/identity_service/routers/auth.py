"""Public auth flows: register, verify, login, refresh (rotating cookie), logout, password reset."""

from __future__ import annotations

import contextlib
from datetime import timedelta

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from tenderhub_common.audit import record_audit
from tenderhub_common.catalog import DEFAULT_SIGNUP_ROLE
from tenderhub_common.db import DbSession
from tenderhub_common.demo import PLATFORM_ORG
from tenderhub_common.errors import AppError, conflict, error_body
from tenderhub_common.reference import STATE_BY_CODE

from .. import crypto
from ..config import get_settings
from ..logic import (
    bus,
    clear_refresh_cookie,
    create_refresh_token,
    get_user,
    get_user_by_email,
    link,
    login_response,
    now,
    revoke_family,
    revoke_user_sessions,
    roles_by_keys,
    session_ended,
    set_refresh_cookie,
)
from ..models import EmailToken, Organization, RefreshToken, User
from ..schemas import (
    EmailIn,
    LoginIn,
    LoginResponse,
    MessageOut,
    PublicConfig,
    RegisterIn,
    RegisterOut,
    ResetPasswordIn,
    TokenIn,
)

router = APIRouter(tags=["auth"])

INVALID_LINK = "This link is invalid or has expired."


@router.get("/public/config", response_model=PublicConfig)
async def public_config(request: Request) -> PublicConfig:
    settings = get_settings()
    return PublicConfig(
        app_name=settings.app_name,
        self_registration=await request.app.state.features.allows("self_registration", None),
        email_verification_required=settings.require_email_verification,
    )


async def _issue_email_token(session: DbSession, user: User, purpose: str, ttl: timedelta) -> str:
    raw = crypto.new_token()
    session.add(EmailToken(user_id=user.id, purpose=purpose, token_hash=crypto.token_hash(raw), expires_at=now() + ttl))
    await session.flush()
    return raw


@router.post("/auth/register", status_code=201, response_model=RegisterOut)
async def register(body: RegisterIn, request: Request, session: DbSession) -> RegisterOut:
    settings = get_settings()
    is_super = body.email == settings.super_admin_email_normalized
    if not is_super and not await request.app.state.features.allows("self_registration", None):
        raise AppError(403, "feature_disabled", "Self sign-up is turned off. Ask an administrator for an invitation.")
    if body.state_code and body.state_code not in STATE_BY_CODE:
        raise AppError(422, "validation_error", "Unknown state.", [{"loc": ["body", "state_code"], "msg": "unknown"}])
    crypto.enforce_password_policy(body.password, body.email)
    if await get_user_by_email(session, body.email) is not None:
        raise conflict("An account with this email already exists.", "email_taken")

    if is_super:
        org_id = PLATFORM_ORG.id
        roles = await roles_by_keys(session, ["super_admin"])
    else:
        org = Organization(name=body.organization_name, type="vendor", state_code=body.state_code, gstin=body.gstin)
        session.add(org)
        await session.flush()
        org_id = org.id
        roles = await roles_by_keys(session, [DEFAULT_SIGNUP_ROLE])

    verify = settings.require_email_verification
    user = User(
        email=body.email,
        password_hash=crypto.hash_password(body.password),
        full_name=body.full_name,
        phone=body.phone,
        organization_id=org_id,
        status="pending_verification" if verify else "active",
        email_verified_at=None if verify else now(),
    )
    user.roles = roles
    session.add(user)
    try:
        await session.flush()
    except IntegrityError as exc:
        raise conflict("An account with this email already exists.", "email_taken") from exc
    if verify:
        raw = await _issue_email_token(session, user, "verify", timedelta(hours=settings.verify_token_ttl_hours))
        await bus(request).publish(
            "user.registered",
            {
                "user_id": str(user.id),
                "email": user.email,
                "full_name": user.full_name,
                "verify_url": link(settings, "/verify-email", raw),
            },
            actor_id=str(user.id),
        )
    await session.commit()
    await record_audit(
        bus(request),
        action="user.registered",
        entity_type="user",
        entity_id=user.id,
        summary=f"{'Super admin' if is_super else 'Vendor'} account registered",
        actor_email=user.email,
        after={"roles": [r.key for r in roles], "organization_id": str(org_id)},
        request=request,
    )
    message = (
        "Check your email for a verification link to finish creating your account."
        if verify
        else "Your account is ready. You can sign in now."
    )
    return RegisterOut(message=message, verification_required=verify)


@router.post("/auth/verify-email", response_model=MessageOut)
async def verify_email(body: TokenIn, request: Request, session: DbSession) -> MessageOut:
    token = await _valid_email_token(session, body.token, "verify")
    user = await get_user(session, token.user_id)
    if user is None:
        raise AppError(400, "invalid_token", INVALID_LINK)
    token.used_at = now()
    if user.status == "pending_verification":
        user.status = "active"
    user.email_verified_at = user.email_verified_at or now()
    await bus(request).publish("user.verified", {"user_id": str(user.id), "email": user.email}, actor_id=str(user.id))
    await session.commit()
    await record_audit(
        bus(request),
        action="user.verified",
        entity_type="user",
        entity_id=user.id,
        summary="Email verified",
        actor_email=user.email,
        request=request,
    )
    return MessageOut(message="Your email is verified. You can sign in now.")


@router.post("/auth/resend-verification", status_code=202, response_model=MessageOut)
async def resend_verification(body: EmailIn, request: Request, session: DbSession) -> MessageOut:
    settings = get_settings()
    user = await get_user_by_email(session, body.email)
    if user is not None and user.status == "pending_verification":
        raw = await _issue_email_token(session, user, "verify", timedelta(hours=settings.verify_token_ttl_hours))
        await bus(request).publish(
            "user.registered",
            {
                "user_id": str(user.id),
                "email": user.email,
                "full_name": user.full_name,
                "verify_url": link(settings, "/verify-email", raw),
            },
            actor_id=str(user.id),
        )
        await session.commit()
    return MessageOut(message="If that account is waiting for verification, we've sent a new link.")


async def _locked(request: Request, key: str) -> bool:
    try:
        return bool(await request.app.state.redis.exists(f"th:lock:{key}"))
    except Exception:
        return False  # fail open: Redis trouble must not lock everyone out


async def _register_failure(request: Request, key: str) -> bool:
    settings = get_settings()
    redis = request.app.state.redis
    try:
        count = await redis.incr(f"th:fail:{key}")
        if count == 1:
            await redis.expire(f"th:fail:{key}", settings.lockout_seconds)
        if count >= settings.max_failed_logins:
            await redis.set(f"th:lock:{key}", "1", ex=settings.lockout_seconds)
            await redis.delete(f"th:fail:{key}")
            return True
    except Exception:
        return False
    return False


async def _clear_failures(request: Request, key: str) -> None:
    with contextlib.suppress(Exception):
        await request.app.state.redis.delete(f"th:fail:{key}", f"th:lock:{key}")


LOCKED = AppError(429, "account_locked", "Too many failed sign-in attempts. Try again in 15 minutes.")


@router.post("/auth/login", response_model=LoginResponse)
async def login(body: LoginIn, request: Request, response: Response, session: DbSession) -> LoginResponse:
    settings = get_settings()
    key = crypto.email_key(body.email)
    if await _locked(request, key):
        raise LOCKED
    user = await get_user_by_email(session, body.email)
    if not crypto.verify_password(user.password_hash if user else None, body.password) or user is None:
        locked = await _register_failure(request, key)
        await record_audit(
            bus(request),
            action="auth.login_failed",
            entity_type="user",
            entity_id=user.id if user else None,
            summary="Failed sign-in" + (" (account locked)" if locked else ""),
            actor_email=body.email,
            request=request,
        )
        if locked:
            raise LOCKED
        raise AppError(401, "invalid_credentials", "Email or password is incorrect.")
    if user.status == "suspended":
        raise AppError(403, "account_suspended", "This account is suspended. Contact your administrator.")
    if user.status == "pending_verification" and settings.require_email_verification:
        raise AppError(403, "email_not_verified", "Verify your email before signing in. Check your inbox for the link.")
    if user.status == "invited":
        raise AppError(401, "invalid_credentials", "Email or password is incorrect.")
    await _clear_failures(request, key)
    if user.password_hash and crypto.needs_rehash(user.password_hash):
        user.password_hash = crypto.hash_password(body.password)
    user.last_login_at = now()
    result = await login_response(session, user, request, response, settings)
    await session.commit()
    await record_audit(
        bus(request),
        action="auth.login",
        entity_type="user",
        entity_id=user.id,
        summary="Signed in",
        actor_email=user.email,
        request=request,
    )
    return result


def _session_error(code: str, message: str) -> JSONResponse:
    settings = get_settings()
    response = JSONResponse(error_body(code, message), status_code=401)
    clear_refresh_cookie(response, settings)
    return response


@router.post("/auth/refresh", response_model=LoginResponse)
async def refresh(request: Request, response: Response, session: DbSession) -> LoginResponse | JSONResponse:
    settings = get_settings()
    raw = request.cookies.get(settings.refresh_cookie_name)
    if not raw:
        return _session_error("unauthorized", "No active session. Sign in to continue.")
    record = (
        await session.execute(select(RefreshToken).where(RefreshToken.token_hash == crypto.token_hash(raw)))
    ).scalar_one_or_none()
    if record is None:
        return _session_error("invalid_token", "Your session has ended. Sign in again.")
    current = now()
    if record.revoked_at is not None:
        within_grace = (current - record.revoked_at).total_seconds() <= settings.refresh_reuse_grace_seconds
        successor = await session.get(RefreshToken, record.replaced_by_id) if record.replaced_by_id else None
        if within_grace and successor is not None and successor.revoked_at is None and successor.expires_at > current:
            # Two tabs refreshed at once: the other one already rotated. Hand out an access token only.
            user = await get_user(session, record.user_id)
            if user is not None and user.status == "active":
                return await login_response(
                    session, user, request, response, settings, issue_refresh=False, sid=record.family_id
                )
        await revoke_family(session, record.family_id)
        await session.commit()
        await session_ended(request, record.user_id, record.family_id, "revoked")
        await record_audit(
            bus(request),
            action="auth.refresh_reuse",
            entity_type="user",
            entity_id=record.user_id,
            summary="A rotated refresh token was reused; the session was revoked",
            request=request,
        )
        return _session_error("invalid_token", "Your session has ended. Sign in again.")
    if record.expires_at <= current:
        return _session_error("token_expired", "Your session has expired. Sign in again.")
    idle = settings.session_idle_minutes
    if idle > 0 and record.created_at <= current - timedelta(minutes=idle):
        # An open app renews every few minutes, so a token this old means nobody used the session for that long.
        await revoke_family(session, record.family_id)
        await session.commit()
        await session_ended(request, record.user_id, record.family_id, "idle")
        return _session_error(
            "session_idle", f"You were signed out after {idle} minutes without activity. Sign in again."
        )
    user = await get_user(session, record.user_id)
    if user is None or user.status != "active":
        await revoke_family(session, record.family_id)
        await session.commit()
        await session_ended(request, record.user_id, record.family_id, "inactive")
        return _session_error("unauthorized", "Your account is not active.")
    new_record, new_raw = await create_refresh_token(
        session, user, request, settings, family_id=record.family_id, family_started_at=record.family_started_at
    )
    record.revoked_at = current
    record.replaced_by_id = new_record.id
    set_refresh_cookie(response, settings, new_raw)
    result = await login_response(session, user, request, response, settings, issue_refresh=False, sid=record.family_id)
    await session.commit()
    return result


@router.post("/auth/logout", status_code=204)
async def logout(request: Request, session: DbSession) -> Response:
    settings = get_settings()
    raw = request.cookies.get(settings.refresh_cookie_name)
    if raw:
        record = (
            await session.execute(select(RefreshToken).where(RefreshToken.token_hash == crypto.token_hash(raw)))
        ).scalar_one_or_none()
        if record is not None:
            await revoke_family(session, record.family_id)
            await session.commit()
            await session_ended(request, record.user_id, record.family_id, "logout")
            await record_audit(
                bus(request),
                action="auth.logout",
                entity_type="user",
                entity_id=record.user_id,
                summary="Signed out",
                request=request,
            )
    response = Response(status_code=204)
    clear_refresh_cookie(response, settings)
    return response


@router.post("/auth/forgot-password", status_code=202, response_model=MessageOut)
async def forgot_password(body: EmailIn, request: Request, session: DbSession) -> MessageOut:
    settings = get_settings()
    user = await get_user_by_email(session, body.email)
    if user is not None and user.status in {"active", "pending_verification"}:
        raw = await _issue_email_token(session, user, "reset", timedelta(minutes=settings.reset_token_ttl_minutes))
        await bus(request).publish(
            "user.password_reset_requested",
            {
                "user_id": str(user.id),
                "email": user.email,
                "full_name": user.full_name,
                "reset_url": link(settings, "/reset-password", raw),
            },
            actor_id=str(user.id),
        )
        await session.commit()
        await record_audit(
            bus(request),
            action="auth.password_reset_requested",
            entity_type="user",
            entity_id=user.id,
            summary="Password reset requested",
            actor_email=user.email,
            request=request,
        )
    return MessageOut(message="If an account exists for that email, we've sent a password reset link.")


async def _valid_email_token(session: DbSession, raw: str, purpose: str) -> EmailToken:
    token = (
        await session.execute(select(EmailToken).where(EmailToken.token_hash == crypto.token_hash(raw)))
    ).scalar_one_or_none()
    if token is None or token.purpose != purpose or token.used_at is not None or token.expires_at <= now():
        raise AppError(400, "invalid_token", INVALID_LINK)
    return token


@router.post("/auth/reset-password", response_model=MessageOut)
async def reset_password(body: ResetPasswordIn, request: Request, session: DbSession) -> MessageOut:
    token = await _valid_email_token(session, body.token, "reset")
    user = await get_user(session, token.user_id)
    if user is None or user.status in {"suspended", "invited"}:
        raise AppError(400, "invalid_token", INVALID_LINK)
    crypto.enforce_password_policy(body.password, user.email)
    user.password_hash = crypto.hash_password(body.password)
    token.used_at = now()
    if user.status == "pending_verification":
        user.status = "active"
        user.email_verified_at = now()
    await revoke_user_sessions(session, user.id)
    await session.commit()
    await session_ended(request, user.id, None, "password_reset")
    await _clear_failures(request, crypto.email_key(user.email))
    await record_audit(
        bus(request),
        action="auth.password_reset",
        entity_type="user",
        entity_id=user.id,
        summary="Password reset; all sessions signed out",
        actor_email=user.email,
        request=request,
    )
    return MessageOut(message="Your password has been changed. Sign in with your new password.")
