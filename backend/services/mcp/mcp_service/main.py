"""TenderHub MCP service: the /mcp endpoint for AI agents, and the Tool Builder REST API."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.routing import Route
from tenderhub_common.app import create_service_app
from tenderhub_common.http import ServiceClient

from .auth import CallerResolver
from .config import get_settings
from .registry import ToolRegistry
from .routers import tools
from .server import McpEndpoint, build_server, build_session_manager

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    state = app.state
    token = state.settings.internal_service_token.get_secret_value()
    owned: list[ServiceClient] = []
    if getattr(state, "clients", None) is None:
        urls = {
            "tender": state.settings.tender_url,
            "identity": state.settings.identity_url,
            "ai": state.settings.ai_url,
            "notification": state.settings.notification_url,
            "document": state.settings.document_url,
        }
        state.clients = {
            name: ServiceClient(name, url, token, timeout=state.settings.tool_call_timeout_seconds)
            for name, url in urls.items()
        }
        owned = list(state.clients.values())
    state.caller_resolver = CallerResolver(
        state.verifier, state.clients["identity"], token, state.settings.pat_cache_seconds
    )
    state.registry = ToolRegistry(
        state.db.sessionmaker,
        state.features,
        state.bus,
        state.clients,
        cache_seconds=state.settings.registry_cache_seconds,
        timeout_seconds=state.settings.tool_call_timeout_seconds,
        max_result_chars=state.settings.max_tool_result_chars,
    )
    state.mcp_sessions = build_session_manager(
        build_server(state.registry), state.settings.mcp_allowed_hosts, state.settings.mcp_allowed_origins
    )
    async with state.mcp_sessions.run():
        try:
            yield
        finally:
            for client in owned:
                await client.aclose()


app = create_service_app(
    name="mcp",
    settings=settings,
    description="MCP server for AI agents and the Tool Builder API.",
    lifespan=lifespan,
)
app.include_router(tools.router)
app.router.routes.append(Route("/mcp", endpoint=McpEndpoint(app.state)))
