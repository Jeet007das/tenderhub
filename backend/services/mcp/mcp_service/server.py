"""The MCP endpoint: a low-level MCP Server with dynamic tools, behind a bearer-token check."""

from __future__ import annotations

from typing import Any

import mcp_types as types
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp.shared.exceptions import MCPError
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import Receive, Scope, Send
from tenderhub_common.errors import AppError, error_body

from .auth import CallerResolver, McpCaller
from .registry import ToolRegistry

INSTRUCTIONS = (
    "TenderHub: Indian public procurement data. Use search_tenders to find tenders (filter by state codes and "
    "domain keys from list_states/list_domains), get_tender for details, closing_soon for deadlines, and "
    "tender_metrics or market_insights for analysis. Values are in INR. Results reflect the caller's permissions."
)


def _caller(ctx: Any) -> McpCaller:
    request = getattr(ctx, "request", None)
    state = getattr(request, "state", None)
    caller = getattr(state, "mcp_caller", None) if state is not None else None
    if not isinstance(caller, McpCaller):
        raise MCPError(-32001, "Unauthenticated")
    return caller


def build_server(registry: ToolRegistry) -> Server[Any]:
    async def list_tools(ctx: Any, params: types.PaginatedRequestParams | None) -> types.ListToolsResult:
        tools = await registry.tools_for(_caller(ctx))
        return types.ListToolsResult(tools=[t.to_mcp() for t in tools])

    async def call_tool(ctx: Any, params: types.CallToolRequestParams) -> types.CallToolResult:
        return await registry.call(_caller(ctx), params.name, params.arguments or {})

    return Server(
        "tenderhub",
        version="0.1.0",
        title="TenderHub",
        instructions=INSTRUCTIONS,
        on_list_tools=list_tools,
        on_call_tool=call_tool,
    )


def build_session_manager(server: Server[Any], hosts: list[str], origins: list[str]) -> StreamableHTTPSessionManager:
    return StreamableHTTPSessionManager(
        app=server,
        json_response=True,
        stateless=True,
        security_settings=TransportSecuritySettings(
            enable_dns_rebinding_protection=True, allowed_hosts=hosts, allowed_origins=origins
        ),
    )


class McpEndpoint:
    """ASGI app for /mcp: authenticate, apply the access policy, then hand over to the MCP transport."""

    def __init__(self, app_state: Any) -> None:
        self.state = app_state

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return
        request = Request(scope)
        resolver: CallerResolver = self.state.caller_resolver
        try:
            caller = await resolver.resolve(request.headers)
            principal = caller.principal
            if caller.client == "assistant":
                if not principal.has("ai.chat"):
                    raise AppError(403, "forbidden", "The assistant needs ai.chat.")
            else:
                if not principal.has("mcp.use"):
                    raise AppError(403, "forbidden", "Your role can't use the MCP server (needs mcp.use).")
                if not await self.state.features.allows("mcp_access", principal):
                    raise AppError(403, "feature_disabled", "API tokens & MCP is turned off by your administrator.")
        except AppError as exc:
            headers = {"WWW-Authenticate": 'Bearer realm="tenderhub"'} if exc.status_code == 401 else None
            response = JSONResponse(error_body(exc.code, exc.message), status_code=exc.status_code, headers=headers)
            await response(scope, receive, send)
            return
        scope.setdefault("state", {})["mcp_caller"] = caller
        await self.state.mcp_sessions.handle_request(scope, receive, send)
