"""The tool catalogue: built-ins (with admin on/off overrides) plus custom tools, filtered per caller."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
from dataclasses import dataclass
from typing import Any

import mcp_types as types
import tenderhub_common.ui_resources as ui_resources
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tenderhub_common.audit import record_audit
from tenderhub_common.errors import AppError
from tenderhub_common.events import EventBus
from tenderhub_common.features import FeatureGate
from tenderhub_common.http import ServiceClient
from tenderhub_common.ui_resources import UI_MIME, UI_SCHEME

from .auth import McpCaller
from .builtin import BUILTIN_TOOLS, BuiltinTool
from .custom import build_request
from .models import BuiltinOverride, CustomTool
from .schema_check import SchemaError, validate_arguments

log = logging.getLogger("mcp.registry")


@dataclass(frozen=True, slots=True)
class ToolEntry:
    name: str
    title: str
    description: str
    input_schema: dict[str, Any]
    permission: str | None
    feature: str | None
    read_only: bool
    enabled: bool
    source: str  # builtin | custom
    builtin: BuiltinTool | None = None
    custom: dict[str, Any] | None = None

    @property
    def ui_uri(self) -> str | None:
        """The UI resource its results carry (MCP Apps' _meta.ui.resourceUri), when it has one."""
        return f"{UI_SCHEME}chart/{self.name}" if self.builtin is not None and self.builtin.ui is not None else None

    def to_mcp(self) -> types.Tool:
        meta = {"ui": {"resourceUri": self.ui_uri}} if self.ui_uri else None
        return types.Tool(
            name=self.name,
            title=self.title,
            description=self.description,
            input_schema=self.input_schema,
            annotations=types.ToolAnnotations(
                title=self.title,
                read_only_hint=self.read_only,
                destructive_hint=False,
                idempotent_hint=self.read_only,
                open_world_hint=False,
            ),
            _meta=meta,
        )


def _custom_fields(tool: CustomTool) -> dict[str, Any]:
    return {
        "id": str(tool.id),
        "service": tool.service,
        "method": tool.method,
        "path_template": tool.path_template,
        "query_params": list(tool.query_params or []),
    }


class ToolRegistry:
    def __init__(
        self,
        sessionmaker: async_sessionmaker[Any],
        features: FeatureGate,
        bus: EventBus,
        clients: dict[str, ServiceClient],
        *,
        cache_seconds: float = 5.0,
        timeout_seconds: float = 20.0,
        max_result_chars: int = 20_000,
    ) -> None:
        self.sessionmaker = sessionmaker
        self.features = features
        self.bus = bus
        self.clients = clients
        self.cache_seconds = cache_seconds
        self.timeout_seconds = timeout_seconds
        self.max_result_chars = max_result_chars
        self._cache: list[ToolEntry] = []
        self._loaded_at = -1e9

    def invalidate(self) -> None:
        self._loaded_at = -1e9

    async def all_tools(self) -> list[ToolEntry]:
        if time.monotonic() - self._loaded_at < self.cache_seconds:
            return self._cache
        async with self.sessionmaker() as session:
            overrides = {o.name: o.enabled for o in (await session.scalars(select(BuiltinOverride))).all()}
            customs = (await session.scalars(select(CustomTool).order_by(CustomTool.name))).all()
        entries = [
            ToolEntry(
                b.name,
                b.title,
                b.description,
                b.input_schema,
                b.permission,
                b.feature,
                b.read_only,
                overrides.get(b.name, True),
                "builtin",
                builtin=b,
            )
            for b in BUILTIN_TOOLS
        ]
        entries += [
            ToolEntry(
                c.name,
                c.title,
                c.description,
                c.input_schema,
                c.required_permission,
                None,
                True,
                c.enabled,
                "custom",
                custom=_custom_fields(c),
            )
            for c in customs
        ]
        self._cache, self._loaded_at = entries, time.monotonic()
        return entries

    async def _allowed(self, entry: ToolEntry, caller: McpCaller) -> bool:
        if entry.permission and not caller.principal.has(entry.permission):
            return False
        if entry.feature and not await self.features.allows(entry.feature, caller.principal):
            return False
        return not (caller.client == "assistant" and not entry.read_only)

    async def tools_for(self, caller: McpCaller) -> list[ToolEntry]:
        return [t for t in await self.all_tools() if t.enabled and await self._allowed(t, caller)]

    async def find(self, name: str) -> ToolEntry | None:
        return next((t for t in await self.all_tools() if t.name == name), None)

    async def execute(self, entry: ToolEntry, caller: McpCaller, arguments: Any) -> Any:
        """Validate and run one tool as the caller. Raises SchemaError or AppError."""
        if not await self._allowed(entry, caller):
            raise AppError(403, "forbidden", f"You can't use the tool '{entry.name}'.")
        args = validate_arguments(entry.input_schema, arguments)
        async with asyncio.timeout(self.timeout_seconds):
            if entry.builtin is not None:
                return await entry.builtin.run(self.clients["tender"], caller, args)
            assert entry.custom is not None
            path, query = build_request(entry.custom["path_template"], entry.custom["query_params"], args)
            return await self.clients[entry.custom["service"]].get(path, bearer=caller.bearer, params=query)

    def ui_resource(self, entry: ToolEntry, arguments: Any, result: Any) -> dict[str, Any] | None:
        """The tool's chart of this result, validated; None when it has none or the data can't be drawn."""
        if entry.builtin is None or entry.builtin.ui is None or not isinstance(arguments, dict):
            return None
        try:
            raw = entry.builtin.ui(arguments, result)
            if raw is None:
                return None
            # One uri per call (the tool's _meta names the template): the same tool asked twice gives two charts.
            digest = hashlib.sha256(json.dumps(arguments, sort_keys=True, default=str).encode()).hexdigest()[:8]
            return ui_resources.resource(ui_resources.normalize_spec(raw), slug=f"{entry.name}-{digest}")
        except ui_resources.SpecError as exc:
            log.warning("tool %s: no chart (%s)", entry.name, exc)
            return None

    def render(self, result: Any) -> str:
        text = json.dumps(result, ensure_ascii=False, default=str, separators=(",", ":"))
        if len(text) > self.max_result_chars:
            text = text[: self.max_result_chars] + "…(truncated)"
        return text

    async def call(self, caller: McpCaller, name: str, arguments: Any) -> types.CallToolResult:
        started = time.perf_counter()
        entry = next((t for t in await self.tools_for(caller) if t.name == name), None)
        ok = False
        try:
            if entry is None:
                raise AppError(404, "not_found", f"Unknown tool '{name}'.")
            result = await self.execute(entry, caller, arguments)
            ok = True
            content: list[types.ContentBlock] = [types.TextContent(type="text", text=self.render(result))]
            ui = self.ui_resource(entry, arguments, result)
            if ui is not None:
                content.append(
                    types.EmbeddedResource(
                        type="resource",
                        resource=types.TextResourceContents(
                            uri=ui["uri"], mime_type=UI_MIME, text=json.dumps(ui, ensure_ascii=False)
                        ),
                    )
                )
            return types.CallToolResult(content=content, structured_content=ui["spec"] if ui else None)
        except SchemaError as exc:
            return _error(f"Invalid arguments: {exc}")
        except AppError as exc:
            return _error(exc.message)
        except TimeoutError:
            return _error("The tool took too long to answer.")
        finally:
            duration_ms = int((time.perf_counter() - started) * 1000)
            log.info("tool %s by %s: %s in %dms", name, caller.client, "ok" if ok else "error", duration_ms)
            if entry is not None:
                await record_audit(
                    self.bus,
                    action="mcp_tool.called",
                    entity_type="mcp_tool",
                    entity_id=name,
                    summary=f"{name} via {caller.client} ({'ok' if ok else 'error'}, {duration_ms} ms)",
                    principal=caller.principal,
                )


def _error(message: str) -> types.CallToolResult:
    return types.CallToolResult(content=[types.TextContent(type="text", text=message)], is_error=True)
