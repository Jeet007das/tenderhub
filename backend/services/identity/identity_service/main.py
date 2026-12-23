"""Identity service: users, organisations, auth, roles, permissions, menus, features, API tokens."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from tenderhub_common.app import create_service_app
from tenderhub_common.security import TokenSigner

from .config import get_settings
from .logic import mirror_features
from .routers import (
    admin_features,
    admin_menus,
    admin_orgs,
    admin_roles,
    admin_users,
    auth,
    internal,
    invitations,
    me,
    tokens,
)
from .seed import seed_catalog, seed_demo

log = logging.getLogger("identity")
settings = get_settings()
MIRROR_EVERY_SECONDS = 60


async def _mirror_loop(app: FastAPI) -> None:
    """Re-publish flags periodically so a Redis restart can't silently re-enable a disabled feature."""
    while True:
        await asyncio.sleep(MIRROR_EVERY_SECONDS)
        try:
            async with app.state.db.sessionmaker() as session:
                await mirror_features(session, app.state.features)
        except Exception as exc:
            log.warning("feature mirror failed: %s", type(exc).__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    if getattr(app.state, "signer", None) is None:
        key_path = settings.jwt_private_key_path
        if not key_path.exists():
            raise RuntimeError(f"JWT private key not found at {key_path}. Run: uv run python scripts/gen_keys.py")
        app.state.signer = TokenSigner(
            key_path.read_bytes(),
            issuer=settings.jwt_issuer,
            audience=settings.jwt_audience,
            ttl_seconds=settings.access_token_ttl_seconds,
        )
    async with app.state.db.sessionmaker() as session:
        await seed_catalog(session)
        if settings.demo_enabled:
            await seed_demo(session)
        await mirror_features(session, app.state.features)
    task = asyncio.create_task(_mirror_loop(app), name="feature-mirror")
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


app = create_service_app(
    name="identity",
    settings=settings,
    lifespan=lifespan,
    description="Users, organisations, authentication, roles, permissions, menus and feature flags.",
)
for module in (
    auth,
    invitations,
    me,
    tokens,
    admin_users,
    admin_roles,
    admin_menus,
    admin_features,
    admin_orgs,
    internal,
):
    app.include_router(module.router)
