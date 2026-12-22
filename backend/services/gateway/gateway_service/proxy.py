"""Streaming reverse proxy: request bodies and responses (including SSE) are never buffered."""

from __future__ import annotations

import logging

import httpx
from fastapi import Request
from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse
from tenderhub_common.errors import AppError
from tenderhub_common.logging import request_id_var

log = logging.getLogger("gateway.proxy")

HOP_BY_HOP = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "trailers",
        "transfer-encoding",
        "upgrade",
    }
)
# Never let a client speak for the gateway or for another service.
STRIPPED_REQUEST = HOP_BY_HOP | {"host", "x-internal-token", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"}
STRIPPED_RESPONSE = HOP_BY_HOP | {"x-request-id"}


def _peer(request: Request) -> str:
    return request.client.host if request.client else ""


def upstream_headers(request: Request) -> list[tuple[str, str]]:
    headers = [(k, v) for k, v in request.headers.items() if k.lower() not in STRIPPED_REQUEST]
    headers += [
        ("x-forwarded-for", _peer(request)),
        ("x-forwarded-proto", request.url.scheme),
        ("x-forwarded-host", request.headers.get("host", "")),
        ("x-request-id", request_id_var.get()),
    ]
    return headers


async def forward(
    request: Request, client: httpx.AsyncClient, service: str, base_url: str, raw_path: str
) -> StreamingResponse:
    query = request.scope.get("query_string", b"").decode("latin-1")
    url = base_url.rstrip("/") + raw_path + (f"?{query}" if query else "")
    has_body = "content-length" in request.headers or "transfer-encoding" in request.headers
    upstream_request = client.build_request(
        request.method,
        url,
        headers=upstream_headers(request),
        content=request.stream() if has_body else None,
    )
    try:
        upstream = await client.send(upstream_request, stream=True)
    except httpx.TimeoutException as exc:
        log.warning("%s timed out", service)
        raise AppError(504, "upstream_timeout", f"The {service} service took too long to answer.") from exc
    except httpx.HTTPError as exc:
        log.warning("%s unreachable: %s", service, type(exc).__name__)
        raise AppError(502, "upstream_unavailable", f"The {service} service is unavailable.") from exc

    response = StreamingResponse(
        upstream.aiter_raw(), status_code=upstream.status_code, background=BackgroundTask(upstream.aclose)
    )
    # Raw header list keeps repeated headers such as Set-Cookie intact.
    response.raw_headers = [
        (k.encode("latin-1"), v.encode("latin-1"))
        for k, v in upstream.headers.multi_items()
        if k.lower() not in STRIPPED_RESPONSE
    ]
    if upstream.headers.get("content-type", "").startswith("text/event-stream"):
        response.raw_headers.append((b"x-accel-buffering", b"no"))
    return response
