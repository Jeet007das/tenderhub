"""Fixed-window rate limits in Redis. Fails open: a Redis outage must not take the API down."""

from __future__ import annotations

import logging
import time

from redis.asyncio import Redis

log = logging.getLogger("gateway.ratelimit")


class RateLimiter:
    def __init__(self, redis: Redis, window_seconds: int = 60) -> None:
        self.redis = redis
        self.window = window_seconds

    async def hit(self, bucket: str, identity: str, limit: int) -> int | None:
        """Count one request. Returns seconds to wait if over the limit, else None."""
        now = time.time()
        window_id = int(now // self.window)
        key = f"th:rl:{bucket}:{identity}:{window_id}"
        try:
            count = await self.redis.incr(key)
            if count == 1:
                await self.redis.expire(key, self.window + 1)
        except Exception as exc:
            log.warning("rate limiter unavailable: %s", type(exc).__name__)
            return None
        if count > limit:
            return max(1, int(self.window - (now % self.window)))
        return None
