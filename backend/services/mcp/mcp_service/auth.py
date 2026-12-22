"""Who is calling /mcp: an access JWT, or a personal access token (th_pat_...) exchanged at identity.

The in-app assistant calls with the user's JWT plus X-Internal-Token; it only gets read-only tools.
Anyone else is an external agent and needs `mcp.use` and the `mcp_access` feature.
"""

from __future__ import annotations

import hashlib
import hmac
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

import jwt
from tenderhub_common.errors import AppError
from tenderhub_common.http import ServiceClient
from tenderhub_common.security import INTERNAL_HEADER, Principal, TokenVerifier

PAT_PREFIX = "th_pat_"


@dataclass(frozen=True, slots=True)
class McpCaller:
    principal: Principal
    bearer: str  # an access JWT, safe to forward to other services
    client: Literal["assistant", "external"]


class CallerResolver:
    def __init__(
        self, verifier: TokenVerifier, identity: ServiceClient, internal_token: str, cache_seconds: float = 60.0
    ) -> None:
        self.verifier = verifier
        self.identity = identity
        self.internal_token = internal_token
        self.cache_seconds = cache_seconds
        self._pat_cache: dict[str, tuple[str, float]] = {}

    async def _exchange(self, pat: str) -> str:
        key = hashlib.sha256(pat.encode()).hexdigest()
        cached = self._pat_cache.get(key)
        now = time.monotonic()
        if cached and cached[1] > now:
            return cached[0]
        try:
            data = await self.identity.post("/internal/tokens/exchange", json={"token": pat})
        except AppError as exc:
            if exc.status_code in (400, 401, 403, 404):
                raise AppError(401, "invalid_token", "The API token is invalid, expired or revoked.") from exc
            raise
        access = str(data["access_token"])
        ttl = min(self.cache_seconds, max(float(data.get("expires_in", 300)) - 30, 0))
        if len(self._pat_cache) > 1000:
            self._pat_cache.clear()
        self._pat_cache[key] = (access, now + ttl)
        return access

    async def resolve(self, headers: Mapping[str, str]) -> McpCaller:
        auth = headers.get("authorization", "")
        scheme, _, token = auth.partition(" ")
        token = token.strip()
        if scheme.lower() != "bearer" or not token:
            raise AppError(401, "unauthorized", "Send Authorization: Bearer <access token or th_pat_ token>.")
        access = await self._exchange(token) if token.startswith(PAT_PREFIX) else token
        try:
            claims = self.verifier.verify(access)
        except jwt.ExpiredSignatureError as exc:
            raise AppError(401, "token_expired", "The access token has expired.") from exc
        except jwt.PyJWTError as exc:
            raise AppError(401, "invalid_token", "The access token is invalid.") from exc
        supplied = headers.get(INTERNAL_HEADER.lower(), "")
        internal = bool(supplied) and hmac.compare_digest(supplied.encode(), self.internal_token.encode())
        return McpCaller(Principal.from_claims(claims), access, "assistant" if internal else "external")
