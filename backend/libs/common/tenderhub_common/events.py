"""Event bus on a Redis Stream. Producers publish; each consuming service reads with its own group.

Event types (payload keys) are listed in docs/API_CONTRACT.md, section "Events".
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

from redis.asyncio import Redis
from redis.exceptions import ConnectionError as RedisConnectionError
from redis.exceptions import ResponseError

STREAM = "tenderhub:events"
DEAD_LETTERS = "tenderhub:events:dlq"
log = logging.getLogger("tenderhub.events")


@dataclass(frozen=True, slots=True)
class Event:
    id: str
    type: str
    source: str
    occurred_at: str
    actor_id: str | None
    payload: dict[str, Any]


Handler = Callable[[Event], Awaitable[None]]


def _match(handlers: Mapping[str, Handler], event_type: str) -> Handler | None:
    if event_type in handlers:
        return handlers[event_type]
    for pattern, handler in handlers.items():
        if pattern == "*" or (pattern.endswith(".*") and event_type.startswith(pattern[:-1])):
            return handler
    return None


class EventBus:
    def __init__(self, redis: Redis, source: str, *, stream: str = STREAM, maxlen: int = 100_000) -> None:
        self.redis = redis
        self.source = source
        self.stream = stream
        self.maxlen = maxlen

    async def publish(self, event_type: str, payload: Mapping[str, Any], *, actor_id: str | None = None) -> str:
        fields = {
            "type": event_type,
            "source": self.source,
            "occurred_at": datetime.now(UTC).isoformat(),
            "actor_id": actor_id or "",
            "payload": json.dumps(payload, default=str),
        }
        return str(await self.redis.xadd(self.stream, fields, maxlen=self.maxlen, approximate=True))  # type: ignore[arg-type]

    async def publish_safe(
        self, event_type: str, payload: Mapping[str, Any], *, actor_id: str | None = None
    ) -> str | None:
        """Publish without failing the caller's request when Redis is unavailable."""
        try:
            return await self.publish(event_type, payload, actor_id=actor_id)
        except Exception as exc:
            log.warning("could not publish %s: %s", event_type, type(exc).__name__)
            return None

    async def ensure_group(self, group: str) -> None:
        try:
            # "$": a new group sees only new events, so a fresh consumer never replays old emails.
            await self.redis.xgroup_create(self.stream, group, id="$", mkstream=True)
        except ResponseError as exc:
            if "BUSYGROUP" not in str(exc):
                raise

    @staticmethod
    def decode(msg_id: str, fields: Mapping[str, str]) -> Event:
        try:
            payload = json.loads(fields.get("payload") or "{}")
        except ValueError:
            payload = {}
        return Event(
            id=msg_id,
            type=fields.get("type", ""),
            source=fields.get("source", ""),
            occurred_at=fields.get("occurred_at", ""),
            actor_id=fields.get("actor_id") or None,
            payload=payload if isinstance(payload, dict) else {},
        )

    async def process_batch(
        self, group: str, consumer: str, handlers: Mapping[str, Handler], *, block_ms: int = 2000, count: int = 20
    ) -> int:
        """Read once, handle, ack. Returns how many events were read. Failures go to the dead-letter stream."""
        response = cast(
            list[Any],
            await self.redis.xreadgroup(group, consumer, {self.stream: ">"}, count=count, block=block_ms),
        )
        handled = 0
        for _stream, entries in response or []:
            for msg_id, fields in entries:
                handled += 1
                event = self.decode(msg_id, fields)
                handler = _match(handlers, event.type)
                try:
                    if handler is not None:
                        await handler(event)
                except Exception as exc:
                    log.exception("handler failed for %s (%s)", event.type, msg_id)
                    await self.redis.xadd(
                        DEAD_LETTERS,
                        cast(Any, {**fields, "group": group, "error": type(exc).__name__}),
                        maxlen=10_000,
                        approximate=True,
                    )
                finally:
                    await self.redis.xack(self.stream, group, msg_id)
        return handled

    async def consume(
        self, group: str, consumer: str, handlers: Mapping[str, Handler], stop: asyncio.Event, *, block_ms: int = 2000
    ) -> None:
        await self.ensure_group(group)
        while not stop.is_set():
            try:
                await self.process_batch(group, consumer, handlers, block_ms=block_ms)
            except RedisConnectionError:
                log.warning("redis unavailable; consumer %s retrying", group)
                await asyncio.sleep(2)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("consumer %s loop error", group)
                await asyncio.sleep(1)


def start_consumer(
    bus: EventBus, group: str, consumer: str, handlers: Mapping[str, Handler]
) -> tuple[asyncio.Task[None], asyncio.Event]:
    stop = asyncio.Event()
    task = asyncio.create_task(bus.consume(group, consumer, handlers, stop), name=f"consumer:{group}")
    return task, stop


async def stop_consumer(task: asyncio.Task[None], stop: asyncio.Event) -> None:
    stop.set()
    try:
        await asyncio.wait_for(task, timeout=5)
    except TimeoutError, asyncio.CancelledError:
        task.cancel()
