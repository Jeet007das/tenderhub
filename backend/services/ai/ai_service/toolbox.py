"""The assistant's tools: read-only MCP tools from our MCP server, called with the user's own token."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from contextlib import AsyncExitStack
from typing import Any, Protocol

from tenderhub_common.security import INTERNAL_HEADER

from .providers.base import ToolSpec

log = logging.getLogger("ai.toolbox")


class Toolbox(Protocol):
    tools: list[ToolSpec]

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]: ...

    async def __aenter__(self) -> Toolbox: ...

    async def __aexit__(self, *exc: object) -> None: ...


ToolboxFactory = Callable[[str], Toolbox]  # bearer -> toolbox


class EmptyToolbox:
    tools: list[ToolSpec] = []

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]:
        return "No tools are available.", False

    async def __aenter__(self) -> EmptyToolbox:
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None


class McpToolbox:
    def __init__(self, url: str, bearer: str, internal_token: str, timeout: float) -> None:
        self.url = url
        self.headers = {"Authorization": f"Bearer {bearer}", INTERNAL_HEADER: internal_token}
        self.timeout = timeout
        self.tools: list[ToolSpec] = []
        self._client: Any = None
        self._stack: AsyncExitStack | None = None

    async def __aenter__(self) -> McpToolbox:
        import httpx2
        from mcp import Client
        from mcp.client.streamable_http import streamable_http_client

        self._stack = AsyncExitStack()
        started = time.perf_counter()
        try:
            http = await self._stack.enter_async_context(
                httpx2.AsyncClient(headers=self.headers, timeout=httpx2.Timeout(self.timeout))
            )
            self._client = await self._stack.enter_async_context(
                Client(streamable_http_client(self.url, http_client=http), cache=None)
            )
            listed = await self._client.list_tools()
            self.tools = [
                ToolSpec(t.name, t.description or t.title or t.name, dict(t.input_schema))
                for t in listed.tools
                if t.annotations is not None and t.annotations.read_only_hint is True
            ]
            log.info("mcp tools ready: %d in %.0fms", len(self.tools), (time.perf_counter() - started) * 1000)
        except BaseException as exc:
            log.warning("mcp unavailable (%s); answering without tools", type(exc).__name__)
            self.tools = []
            self._client = None
            await self._stack.aclose()
            self._stack = None
            if not isinstance(exc, Exception):
                raise
        return self

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]:
        if self._client is None or name not in {t.name for t in self.tools}:
            return f"Tool '{name}' is not available.", False
        try:
            result = await self._client.call_tool(name, arguments, read_timeout_seconds=self.timeout)
        except Exception as exc:
            return f"The tool failed ({type(exc).__name__}).", False
        text = "\n".join(getattr(c, "text", "") for c in result.content if getattr(c, "text", None))
        return text, not result.is_error

    async def __aexit__(self, *exc: object) -> None:
        if self._stack is not None:
            await self._stack.aclose()


def mcp_toolbox_factory(url: str, internal_token: str, timeout: float) -> ToolboxFactory:
    return lambda bearer: McpToolbox(url, bearer, internal_token, timeout)
