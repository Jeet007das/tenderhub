"""The assistant's tools: read-only MCP tools from our MCP server, called with the user's own token."""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable
from contextlib import AsyncExitStack
from typing import Any, Protocol

import tenderhub_common.ui_resources as ui_resources
from tenderhub_common.security import INTERNAL_HEADER

from .providers.base import ToolSpec

log = logging.getLogger("ai.toolbox")


class Toolbox(Protocol):
    tools: list[ToolSpec]

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]: ...

    def take_ui(self) -> list[dict[str, Any]]:
        """UI resources (charts, tables) the last calls returned, once each."""
        ...

    async def __aenter__(self) -> Toolbox: ...

    async def __aexit__(self, *exc: object) -> None: ...


ToolboxFactory = Callable[[str], Toolbox]  # bearer -> toolbox


class EmptyToolbox:
    tools: list[ToolSpec] = []

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]:
        return "No tools are available.", False

    def take_ui(self) -> list[dict[str, Any]]:
        return []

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
        self._ui: list[dict[str, Any]] = []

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
        if not result.is_error:
            self._ui.extend(ui_from_content(result.content))
        return text, not result.is_error

    def take_ui(self) -> list[dict[str, Any]]:
        out, self._ui = self._ui, []
        return out

    async def __aexit__(self, *exc: object) -> None:
        if self._stack is not None:
            await self._stack.aclose()


def ui_from_content(content: list[Any]) -> list[dict[str, Any]]:
    """TenderHub UI resources embedded in a tool result, re-validated here (the MCP server is trusted, its data less
    so). Anything else embedded is ignored."""
    out: list[dict[str, Any]] = []
    for block in content:
        res = getattr(block, "resource", None) if getattr(block, "type", None) == "resource" else None
        text = getattr(res, "text", None)
        if res is None or not isinstance(text, str):
            continue
        try:
            payload = json.loads(text)
        except ValueError:
            continue
        found = ui_resources.from_resource(str(res.uri), str(res.mime_type or ""), payload)
        if found is not None:
            out.append(found)
    return out[:4]


def mcp_toolbox_factory(url: str, internal_token: str, timeout: float) -> ToolboxFactory:
    return lambda bearer: McpToolbox(url, bearer, internal_token, timeout)
