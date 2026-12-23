"""Tender service: tenders, bids, evaluation, awards, search, metrics (port 9002)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.exc import DBAPIError
from tenderhub_common.app import create_service_app
from tenderhub_common.http import ServiceClient

from .config import get_settings
from .routers import bids, discovery, imports, internal, metrics, tenders
from .tasks import close_loop

log = logging.getLogger("tender.main")
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    if getattr(app.state, "identity", None) is None:
        app.state.identity = ServiceClient(
            "identity", settings.identity_url, settings.internal_service_token.get_secret_value(), timeout=5
        )
    if settings.seed_demo and settings.app_env != "prod":
        from .seed import seed_if_empty

        try:
            await seed_if_empty(app.state.db)
        except DBAPIError:
            log.exception("demo seed skipped: run the tender migrations first")
    task = (
        asyncio.create_task(close_loop(app, settings.close_loop_seconds)) if settings.close_loop_seconds > 0 else None
    )
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await app.state.identity.aclose()


app = create_service_app(
    name="tender",
    settings=settings,
    description="Tenders, bids, evaluation, awards, search and metrics.",
    lifespan=lifespan,
)
for module in (imports, tenders, bids, metrics, discovery, internal):  # imports first: its paths are literal
    app.include_router(module.router)
