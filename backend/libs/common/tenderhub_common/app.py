"""create_service_app(): the same middleware, errors, health checks and resources for every service.

Resources on app.state (set in the lifespan unless a test set them first):
  settings, db (Database), redis (Redis), bus (EventBus), features (FeatureGate), verifier (TokenVerifier)
"""

from __future__ import annotations

from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis

from .config import CommonSettings
from .db import Database
from .errors import install_error_handlers
from .events import EventBus
from .features import FeatureGate
from .logging import RequestContextMiddleware, setup_logging
from .security import TokenVerifier

ReadinessCheck = Callable[[FastAPI], Awaitable[bool]]
Lifespan = Callable[[FastAPI], AbstractAsyncContextManager[None]]


def create_service_app(
    *,
    name: str,
    settings: CommonSettings,
    version: str = "0.1.0",
    description: str = "",
    lifespan: Lifespan | None = None,
    use_db: bool = True,
    use_redis: bool = True,
    readiness: dict[str, ReadinessCheck] | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def _lifespan(app: FastAPI) -> AsyncGenerator[None]:
        setup_logging(name, settings.log_level)
        state = app.state
        state.settings = getattr(state, "settings", None) or settings
        owned: list[Any] = []
        if use_db and getattr(state, "db", None) is None:
            state.db = Database(settings.database_url)
            owned.append(state.db)
        if use_redis and getattr(state, "redis", None) is None:
            state.redis = Redis.from_url(settings.redis_url, decode_responses=True)
            owned.append(state.redis)
        if use_redis:
            state.bus = getattr(state, "bus", None) or EventBus(state.redis, name)
            state.features = getattr(state, "features", None) or FeatureGate(state.redis)
        if getattr(state, "verifier", None) is None:
            state.verifier = TokenVerifier.from_settings(settings)
        try:
            if lifespan is not None:
                async with lifespan(app):
                    yield
            else:
                yield
        finally:
            for resource in owned:
                if isinstance(resource, Database):
                    await resource.dispose()
                else:
                    await resource.aclose()

    app = FastAPI(
        title=f"TenderHub {name} service",
        version=version,
        description=description,
        lifespan=_lifespan,
    )
    app.add_middleware(RequestContextMiddleware)
    install_error_handlers(app)
    checks = dict(readiness or {})

    @app.get("/health/live", tags=["health"])
    async def live() -> dict[str, str]:
        return {"status": "ok", "service": name}

    @app.get("/health/ready", tags=["health"])
    async def ready(request: Request) -> JSONResponse:
        results: dict[str, bool] = {}
        if use_db:
            results["database"] = await request.app.state.db.ping()
        if use_redis:
            try:
                results["redis"] = bool(await request.app.state.redis.ping())
            except Exception:
                results["redis"] = False
        for check_name, check in checks.items():
            try:
                results[check_name] = await check(request.app)
            except Exception:
                results[check_name] = False
        ok = all(results.values())
        return JSONResponse(
            {"status": "ready" if ok else "degraded", "service": name, "checks": results},
            status_code=200 if ok else 503,
        )

    return app
