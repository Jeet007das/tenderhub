"""Service-to-service HTTP. Internal routes use X-Internal-Token; user-context calls forward the bearer."""

from __future__ import annotations

import logging
from typing import Any

import httpx

from .errors import AppError
from .logging import request_id_var
from .security import INTERNAL_HEADER

log = logging.getLogger("tenderhub.http")


class ServiceClient:
    def __init__(
        self,
        name: str,
        base_url: str,
        internal_token: str,
        *,
        timeout: float = 10.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.name = name
        self._client = httpx.AsyncClient(base_url=base_url, timeout=timeout, transport=transport)
        self._internal_token = internal_token

    def _headers(self, bearer: str | None) -> dict[str, str]:
        headers = {"X-Request-ID": request_id_var.get()}
        if bearer:
            headers["Authorization"] = f"Bearer {bearer}"
        else:
            headers[INTERNAL_HEADER] = self._internal_token
        return headers

    async def request(
        self,
        method: str,
        path: str,
        *,
        bearer: str | None = None,
        params: dict[str, Any] | None = None,
        json: Any = None,
    ) -> Any:
        try:
            response = await self._client.request(method, path, params=params, json=json, headers=self._headers(bearer))
        except httpx.HTTPError as exc:
            log.warning("%s unreachable: %s", self.name, type(exc).__name__)
            raise AppError(502, "upstream_unavailable", f"The {self.name} service is unavailable.") from exc
        if response.status_code >= 400:
            try:
                error = response.json().get("error", {})
            except ValueError:
                error = {}
            raise AppError(
                response.status_code if response.status_code < 500 else 502,
                error.get("code", "upstream_error"),
                error.get("message", f"The {self.name} service returned an error."),
                error.get("details"),
            )
        if response.status_code == 204 or not response.content:
            return None
        return response.json()

    async def get(self, path: str, **kwargs: Any) -> Any:
        return await self.request("GET", path, **kwargs)

    async def post(self, path: str, **kwargs: Any) -> Any:
        return await self.request("POST", path, **kwargs)

    async def aclose(self) -> None:
        await self._client.aclose()
