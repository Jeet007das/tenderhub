"""Gateway prefix table (docs/API_CONTRACT.md section 2). Longest prefix wins."""

from __future__ import annotations

import re
from dataclasses import dataclass

ROUTES: dict[str, str] = {
    # identity
    "/api/auth": "identity",
    "/api/me": "identity",
    "/api/invitations": "identity",
    "/api/public": "identity",
    "/api/organizations": "identity",
    "/api/tokens": "identity",
    "/api/admin/users": "identity",
    "/api/admin/admins": "identity",
    "/api/admin/roles": "identity",
    "/api/admin/permissions": "identity",
    "/api/admin/menus": "identity",
    "/api/admin/features": "identity",
    "/api/admin/organizations": "identity",
    # tender
    "/api/meta": "tender",
    "/api/tenders": "tender",
    "/api/bids": "tender",
    "/api/clarifications": "tender",
    "/api/metrics": "tender",
    "/api/watchlist": "tender",
    "/api/saved-searches": "tender",
    "/api/calendar": "tender",
    "/api/recommendations": "tender",
    # document
    "/api/documents": "document",
    # ai
    "/api/ai": "ai",
    # notification
    "/api/notifications": "notification",
    "/api/admin/audit": "notification",
    "/api/admin/mail-log": "notification",
    # mcp
    "/api/mcp-tools": "mcp",
    "/mcp": "mcp",
}
_ORDERED = sorted(ROUTES.items(), key=lambda item: len(item[0]), reverse=True)

PUBLIC_PREFIXES = ("/api/public", "/api/auth", "/api/invitations")
AUTH_LIMITED = frozenset(
    {"/api/auth/login", "/api/auth/register", "/api/auth/forgot-password", "/api/auth/resend-verification"}
)
_SIGNED_CONTENT = re.compile(r"^/api/documents/[^/]+/content$")
_ENCODED_TRICKS = re.compile(r"%(2f|5c|2e)", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class Target:
    service: str
    prefix: str
    upstream_path: str  # raw (still percent-encoded) path to send upstream


def _matches(path: str, prefix: str) -> bool:
    return path == prefix or path.startswith(prefix + "/")


def resolve(path: str, raw_path: str) -> Target | None:
    for prefix, service in _ORDERED:
        if _matches(path, prefix):
            upstream = raw_path[4:] if prefix.startswith("/api/") else raw_path
            return Target(service=service, prefix=prefix, upstream_path=upstream or "/")
    return None


def is_forbidden_path(path: str, raw_path: str) -> bool:
    """Internal routes, dot segments and encoded separators never pass the gateway."""
    segments = path.split("/")
    if "internal" in segments or "/internal" in path:
        return True
    if any(seg in {".", ".."} for seg in segments):
        return True
    return bool(_ENCODED_TRICKS.search(raw_path))


def is_public(method: str, path: str, query: dict[str, str]) -> bool:
    if any(_matches(path, p) for p in PUBLIC_PREFIXES):
        return True
    return method == "GET" and bool(_SIGNED_CONTENT.match(path)) and "exp" in query and "sig" in query


def rate_bucket(
    method: str, path: str, settings_limits: tuple[int, int, int], agent_limit: int = 40
) -> tuple[str, int, bool]:
    """(bucket, limit, per_ip). Auth endpoints are per IP; the rest per user (or IP if anonymous)."""
    auth_limit, ai_limit, default_limit = settings_limits
    if method == "POST" and path in AUTH_LIMITED:
        return "auth", auth_limit, True
    if method == "POST" and path.startswith("/api/ai/agent/"):
        return "agent", agent_limit, False
    if method == "POST" and path.startswith("/api/ai/chat/"):
        return "ai", ai_limit, False
    return "default", default_limit, False
