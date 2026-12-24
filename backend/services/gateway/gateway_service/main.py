"""API gateway: one entry point for the browser and AI agents.

Routes /api/* and /mcp to services, blocks /internal, pre-checks JWTs, rate-limits, adds security
headers and CORS, aggregates health, and serves the built frontend with SPA fallback.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from tenderhub_common.app import create_service_app
from tenderhub_common.errors import AppError, error_body
from tenderhub_common.security import principal_from_token, require_permissions

from . import routing
from .config import get_settings
from .proxy import forward
from .ratelimit import RateLimiter

settings = get_settings()
ALL_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]
SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
)


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                present = {k.lower() for k, _ in headers}
                headers += [(k, v) for k, v in SECURITY_HEADERS if k not in present]
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_wrapper)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    owned = getattr(app.state, "http", None) is None
    if owned:
        app.state.http = httpx.AsyncClient(
            timeout=httpx.Timeout(
                connect=settings.upstream_connect_timeout, read=settings.upstream_read_timeout, write=60.0, pool=10.0
            ),
            limits=httpx.Limits(max_connections=200, max_keepalive_connections=50),
            follow_redirects=False,
        )
    app.state.limiter = getattr(app.state, "limiter", None) or RateLimiter(app.state.redis)
    try:
        yield
    finally:
        if owned:
            await app.state.http.aclose()


app = create_service_app(
    name="gateway",
    settings=settings,
    lifespan=lifespan,
    use_db=False,
    description="Single entry point: routing, auth pre-check, rate limits, CORS, health, static frontend.",
)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "Retry-After"],
)


@app.get("/api/system/health", tags=["system"], dependencies=[Depends(require_permissions("admin.system.view"))])
async def system_health(request: Request) -> dict[str, Any]:
    client: httpx.AsyncClient = request.app.state.http

    async def probe(name: str, url: str) -> dict[str, Any]:
        started = time.perf_counter()
        try:
            response = await client.get(f"{url.rstrip('/')}/health/ready", timeout=settings.health_timeout)
            latency = round((time.perf_counter() - started) * 1000)
            try:
                checks = response.json().get("checks", {})
            except ValueError:
                checks = {}
            status = "up" if response.status_code == 200 else "degraded"
            return {"name": name, "url": url, "status": status, "latency_ms": latency, "checks": checks}
        except httpx.HTTPError:
            return {"name": name, "url": url, "status": "down", "latency_ms": None, "checks": {}}

    try:
        redis_ok = bool(await request.app.state.redis.ping())
    except Exception:
        redis_ok = False
    services = [
        {"name": "gateway", "url": settings.gateway_url, "status": "up", "latency_ms": 0, "checks": {"redis": redis_ok}}
    ]
    services += await asyncio.gather(*(probe(n, u) for n, u in settings.service_urls().items()))
    return {"services": services}


async def _limited(request: Request, path: str, identity_user: str | None) -> Response | None:
    bucket, limit, per_ip = routing.rate_bucket(
        request.method,
        path,
        (
            settings.rate_limit_auth_per_minute,
            settings.rate_limit_ai_per_minute,
            settings.rate_limit_default_per_minute,
        ),
        settings.rate_limit_agent_per_minute,
    )
    ip = request.client.host if request.client else "unknown"
    identity = ip if per_ip or identity_user is None else f"u:{identity_user}"
    retry_after = await request.app.state.limiter.hit(bucket, identity, limit)
    if retry_after is None:
        return None
    response = Response(
        content=_json(error_body("rate_limited", "Too many requests. Slow down and try again shortly.")),
        status_code=429,
        media_type="application/json",
        headers={"Retry-After": str(retry_after)},
    )
    return response


def _json(body: dict[str, Any]) -> bytes:
    import json

    return json.dumps(body).encode()


async def _proxy(request: Request) -> Response:
    path = request.url.path
    raw_path = request.scope.get("raw_path", path.encode()).decode("latin-1").split("?", 1)[0]
    if routing.is_forbidden_path(path, raw_path):
        raise AppError(404, "not_found", "Not found.")
    target = routing.resolve(path, raw_path)
    if target is None:
        raise AppError(404, "not_found", "No API route matches this path.")

    user_id: str | None = None
    is_mcp = target.prefix == "/mcp"
    if (
        not is_mcp
        and request.method != "OPTIONS"
        and not routing.is_public(request.method, path, dict(request.query_params))
    ):
        header = request.headers.get("authorization", "")
        scheme, _, token = header.partition(" ")
        if scheme.lower() != "bearer" or not token:
            raise AppError(401, "unauthorized", "Sign in to continue.")
        user_id = str(principal_from_token(request, token.strip()).user_id)

    limited = await _limited(request, path, user_id)
    if limited is not None:
        return limited
    base_url = settings.service_urls()[target.service]
    return await forward(request, request.app.state.http, target.service, base_url, target.upstream_path)


@app.api_route("/api/{rest:path}", methods=ALL_METHODS, include_in_schema=False)
async def api_proxy(request: Request, rest: str) -> Response:
    return await _proxy(request)


@app.api_route("/mcp", methods=ALL_METHODS, include_in_schema=False)
async def mcp_root(request: Request) -> Response:
    return await _proxy(request)


@app.api_route("/mcp/{rest:path}", methods=ALL_METHODS, include_in_schema=False)
async def mcp_proxy(request: Request, rest: str) -> Response:
    return await _proxy(request)


@app.get("/{rest:path}", include_in_schema=False)
async def frontend(rest: str) -> Response:
    dist = settings.frontend_dist
    index = dist / "index.html"
    if not index.is_file():
        raise AppError(404, "not_found", "The frontend is not built. Run `npm run build` in frontend/.")
    root = dist.resolve()
    candidate = (dist / rest).resolve()
    if rest and candidate.is_file() and candidate.is_relative_to(root):
        cache = "public, max-age=31536000, immutable" if rest.startswith("assets/") else "no-cache"
        return FileResponse(candidate, headers={"Cache-Control": cache})
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
