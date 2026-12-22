"""Per-provider health with a circuit breaker.

After a failure the provider is skipped until its cooldown ends (long for auth/unavailable, short for transient
errors); the next request then tries it again ("half-open"). One WARNING is logged per state change."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from typing import Any, Literal

from .base import FailureKind

log = logging.getLogger("ai.providers")
Status = Literal["ok", "degraded", "unavailable"]


class ProviderHealth:
    def __init__(
        self, name: str, *, long_cooldown: float, short_cooldown: float, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self.name = name
        self.long_cooldown = long_cooldown
        self.short_cooldown = short_cooldown
        self.clock = clock
        self.open_until = 0.0
        self.failed = False
        self.code: str | None = None

    def available(self) -> bool:
        """False while the breaker is open: callers go straight to the fallback."""
        return self.clock() >= self.open_until

    def status(self) -> Status:
        if not self.available():
            return "unavailable"
        return "degraded" if self.failed else "ok"

    def record_failure(self, kind: FailureKind, code: str) -> None:
        cooldown = self.long_cooldown if kind in ("auth", "unavailable") else self.short_cooldown
        before, before_code = self.status(), self.code
        self.failed, self.code = True, code
        self.open_until = self.clock() + cooldown
        if before != "unavailable" or before_code != code:
            log.warning("%s unavailable for %.0fs after %s error (%s)", self.name, cooldown, kind, code)

    def record_success(self) -> None:
        if self.failed:
            log.warning("%s is answering again", self.name)
        self.failed, self.code, self.open_until = False, None, 0.0

    def snapshot(self) -> dict[str, Any]:
        return {
            "status": self.status(),
            "error": self.code,
            "retry_in_seconds": max(0, round(self.open_until - self.clock())),
        }
