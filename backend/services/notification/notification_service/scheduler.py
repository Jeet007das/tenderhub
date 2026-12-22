"""Background loop for time-based notifications (deadline reminders)."""

from __future__ import annotations

import asyncio
import contextlib
import logging

from .handlers import EventProcessor

log = logging.getLogger("tenderhub.notification.scheduler")


async def run_scheduler(processor: EventProcessor, redis: object, interval: int, stop: asyncio.Event) -> None:
    while not stop.is_set():
        try:
            sent = await processor.deadline_reminders(redis)
            if sent:
                log.info("sent %d deadline reminders", sent)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.warning("deadline reminder run failed: %s", type(exc).__name__)
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), timeout=interval)
