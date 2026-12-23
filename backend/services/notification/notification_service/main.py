"""Notification service: in-app notifications, email, deadline reminders and the audit log store."""

from __future__ import annotations

import asyncio
import os
import socket
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from tenderhub_common.app import create_service_app
from tenderhub_common.events import start_consumer, stop_consumer
from tenderhub_common.http import ServiceClient

from .config import get_settings
from .handlers import EventProcessor
from .mailer import Mailer
from .routers import admin, internal, notifications
from .scheduler import run_scheduler

settings = get_settings()
CONSUMER_GROUP = "notification"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    state = app.state
    token = settings.internal_service_token.get_secret_value()
    owned: list[ServiceClient] = []
    if getattr(state, "identity", None) is None:
        state.identity = ServiceClient("identity", settings.identity_url, token)
        owned.append(state.identity)
    if getattr(state, "tender", None) is None:
        state.tender = ServiceClient("tender", settings.tender_url, token)
        owned.append(state.tender)
    if getattr(state, "mailer", None) is None:
        state.mailer = Mailer(settings, state.db.sessionmaker)
    state.processor = EventProcessor(
        settings=settings,
        db=state.db,
        mailer=state.mailer,
        identity=state.identity,
        tender=state.tender,
        features=state.features,
    )
    consumer = None
    if settings.consumer_enabled:
        name = f"notification-{socket.gethostname()}-{os.getpid()}"
        consumer = start_consumer(state.bus, CONSUMER_GROUP, name, state.processor.handlers())
    scheduler: tuple[asyncio.Task[None], asyncio.Event] | None = None
    if settings.scheduler_enabled:
        stop = asyncio.Event()
        task = asyncio.create_task(
            run_scheduler(state.processor, state.redis, settings.scheduler_interval_seconds, stop), name="scheduler"
        )
        scheduler = (task, stop)
    try:
        yield
    finally:
        if consumer is not None:
            await stop_consumer(*consumer)
        if scheduler is not None:
            await stop_consumer(*scheduler)
        for client in owned:
            await client.aclose()


app = create_service_app(
    name="notification",
    settings=settings,
    description="In-app notifications, email, deadline reminders and the TenderHub audit log.",
    lifespan=lifespan,
)
app.include_router(notifications.router)
app.include_router(admin.router)
app.include_router(internal.router)
