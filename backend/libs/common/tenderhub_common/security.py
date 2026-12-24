"""RS256 access tokens: identity signs, every service verifies with the public key."""

from __future__ import annotations

import hmac
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Annotated, Any

import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .config import CommonSettings
from .errors import AppError

ALGORITHM = "RS256"
INTERNAL_HEADER = "X-Internal-Token"
_bearer = HTTPBearer(auto_error=False, description="Access token from POST /api/auth/login")


@dataclass(frozen=True, slots=True)
class Principal:
    """The signed-in user as the access token describes them."""

    user_id: uuid.UUID
    email: str
    name: str
    org_id: uuid.UUID | None = None
    org_type: str | None = None  # platform | buyer | vendor
    org_name: str | None = None
    roles: frozenset[str] = field(default_factory=frozenset)
    permissions: frozenset[str] = field(default_factory=frozenset)
    token_id: str = ""
    via: str = "session"  # session | api_token
    session_id: str = ""  # the login session (identity's refresh-token family); empty for API tokens

    def has(self, *perms: str) -> bool:
        return all(p in self.permissions for p in perms)

    def has_any(self, *perms: str) -> bool:
        return any(p in self.permissions for p in perms)

    @property
    def is_super_admin(self) -> bool:
        return "super_admin" in self.roles

    @property
    def is_admin(self) -> bool:
        return bool({"super_admin", "admin"} & self.roles)

    def claims(self) -> dict[str, Any]:
        return {
            "sub": str(self.user_id),
            "email": self.email,
            "name": self.name,
            "org_id": str(self.org_id) if self.org_id else None,
            "org_type": self.org_type,
            "org_name": self.org_name,
            "roles": sorted(self.roles),
            "perms": sorted(self.permissions),
            "via": self.via,
        } | ({"sid": self.session_id} if self.session_id else {})

    @classmethod
    def from_claims(cls, claims: dict[str, Any]) -> Principal:
        org_id = claims.get("org_id")
        return cls(
            user_id=uuid.UUID(claims["sub"]),
            email=claims.get("email", ""),
            name=claims.get("name", ""),
            org_id=uuid.UUID(org_id) if org_id else None,
            org_type=claims.get("org_type"),
            org_name=claims.get("org_name"),
            roles=frozenset(claims.get("roles") or ()),
            permissions=frozenset(claims.get("perms") or ()),
            token_id=claims.get("jti", ""),
            via=claims.get("via", "session"),
            session_id=str(claims.get("sid") or ""),
        )


class TokenSigner:
    def __init__(self, private_key_pem: str | bytes, *, issuer: str, audience: str, ttl_seconds: int = 900):
        self._key = private_key_pem
        self.issuer = issuer
        self.audience = audience
        self.ttl_seconds = ttl_seconds

    def sign(self, principal: Principal, *, ttl_seconds: int | None = None) -> tuple[str, int]:
        now = int(time.time())
        ttl = ttl_seconds or self.ttl_seconds
        payload = principal.claims() | {
            "iss": self.issuer,
            "aud": self.audience,
            "iat": now,
            "exp": now + ttl,
            "jti": uuid.uuid4().hex,
            "typ": "access",
        }
        return jwt.encode(payload, self._key, algorithm=ALGORITHM), ttl


class TokenVerifier:
    def __init__(self, public_key_pem: str | bytes, *, issuer: str, audience: str) -> None:
        self._key = public_key_pem
        self.issuer = issuer
        self.audience = audience

    @classmethod
    def from_settings(cls, settings: CommonSettings) -> TokenVerifier:
        path = settings.jwt_public_key_path
        if not path.exists():
            raise RuntimeError(f"JWT public key not found at {path}. Run: uv run python scripts/gen_keys.py")
        return cls(path.read_bytes(), issuer=settings.jwt_issuer, audience=settings.jwt_audience)

    def verify(self, token: str) -> dict[str, Any]:
        claims: dict[str, Any] = jwt.decode(
            token,
            self._key,
            algorithms=[ALGORITHM],
            audience=self.audience,
            issuer=self.issuer,
            options={"require": ["exp", "iat", "sub", "typ"]},
        )
        if claims.get("typ") != "access":
            raise jwt.InvalidTokenError("not an access token")
        return claims


def principal_from_token(request: Request, token: str) -> Principal:
    try:
        claims = request.app.state.verifier.verify(token)
    except jwt.ExpiredSignatureError as exc:
        raise AppError(401, "token_expired", "Your session has expired. Sign in again.") from exc
    except jwt.PyJWTError as exc:
        raise AppError(401, "invalid_token", "Sign in to continue.") from exc
    return Principal.from_claims(claims)


async def get_principal(request: Request, creds: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> Principal:
    if creds is None or creds.scheme.lower() != "bearer":
        raise AppError(401, "unauthorized", "Sign in to continue.")
    principal = principal_from_token(request, creds.credentials)
    request.state.principal = principal
    request.state.access_token = creds.credentials
    return principal


async def optional_principal(
    request: Request, creds: HTTPAuthorizationCredentials | None = Depends(_bearer)
) -> Principal | None:
    if creds is None:
        return None
    return await get_principal(request, creds)


CurrentUser = Annotated[Principal, Depends(get_principal)]


def require_permissions(*perms: str, any_of: bool = False) -> Callable[..., Awaitable[Principal]]:
    """Dependency: the caller must hold every permission (or at least one with any_of=True)."""

    async def dependency(principal: CurrentUser) -> Principal:
        allowed = principal.has_any(*perms) if any_of else principal.has(*perms)
        if not allowed:
            raise AppError(403, "forbidden", "You don't have permission to do that.", {"required": list(perms)})
        return principal

    return dependency


async def require_internal(request: Request) -> None:
    """Service-to-service routes (/internal/*). The gateway never forwards these."""
    expected = request.app.state.settings.internal_service_token.get_secret_value()
    supplied = request.headers.get(INTERNAL_HEADER, "")
    if not supplied or not hmac.compare_digest(supplied.encode(), expected.encode()):
        raise AppError(401, "unauthorized", "Internal route.")


def client_ip(request: Request) -> str:
    """The end user's IP: the gateway's X-Forwarded-For when the hop is local, else the peer."""
    peer = request.client.host if request.client else ""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded and peer in {"127.0.0.1", "::1", "testclient"}:
        return forwarded.split(",")[0].strip()[:64]
    return peer[:64]
