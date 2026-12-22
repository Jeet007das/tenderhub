"""Feature flags. Identity owns them and mirrors them into Redis; every service reads the mirror.

Redis hash tenderhub:features, field = feature key, value = {"enabled": bool, "roles": [role keys]}.
An empty roles list means every role. A missing feature counts as enabled (unknown, not configured).
"""

from __future__ import annotations

import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, cast

from fastapi import Request
from redis.asyncio import Redis

from .errors import AppError
from .security import CurrentUser, Principal

FEATURES_KEY = "tenderhub:features"


@dataclass(frozen=True, slots=True)
class FeatureState:
    enabled: bool = True
    roles: tuple[str, ...] = ()

    def allows(self, principal: Principal | None) -> bool:
        if not self.enabled:
            return False
        if not self.roles or principal is None:
            return True
        return principal.is_super_admin or bool(set(self.roles) & principal.roles)


class FeatureGate:
    def __init__(self, redis: Redis, *, cache_seconds: float = 3.0) -> None:
        self.redis = redis
        self.cache_seconds = cache_seconds
        self._cache: dict[str, FeatureState] = {}
        self._loaded_at = 0.0

    async def snapshot(self) -> dict[str, FeatureState]:
        if time.monotonic() - self._loaded_at < self.cache_seconds:
            return self._cache
        try:
            raw = cast(dict[str, str], await self.redis.hgetall(FEATURES_KEY))  # type: ignore[misc]
        except Exception:
            return self._cache  # Redis blip: keep the last known flags
        parsed: dict[str, FeatureState] = {}
        for key, value in raw.items():
            try:
                data = json.loads(value)
                parsed[key] = FeatureState(bool(data.get("enabled", True)), tuple(data.get("roles") or ()))
            except ValueError, AttributeError:
                continue
        self._cache, self._loaded_at = parsed, time.monotonic()
        return parsed

    async def allows(self, key: str, principal: Principal | None) -> bool:
        state = (await self.snapshot()).get(key, FeatureState())
        return state.allows(principal)

    async def publish(self, states: dict[str, FeatureState]) -> None:
        """Identity only: replace the mirror with the current flags."""
        mapping = {k: json.dumps({"enabled": s.enabled, "roles": list(s.roles)}) for k, s in states.items()}
        async with self.redis.pipeline(transaction=True) as pipe:
            pipe.delete(FEATURES_KEY)
            if mapping:
                pipe.hset(FEATURES_KEY, mapping=cast(Any, mapping))
            await pipe.execute()
        self._loaded_at = 0.0


def require_feature(key: str) -> Callable[..., Awaitable[Principal]]:
    async def dependency(request: Request, principal: CurrentUser) -> Principal:
        if not await request.app.state.features.allows(key, principal):
            raise AppError(
                403, "feature_disabled", "This feature is turned off by your administrator.", {"feature": key}
            )
        return principal

    return dependency
