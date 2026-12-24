"""TenderHub AI service: RAG chat agent, tender insights, smart search and the knowledge base."""

from __future__ import annotations

import asyncio
import socket
from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from typing import Any

from fastapi import FastAPI
from tenderhub_common.app import create_service_app
from tenderhub_common.events import start_consumer, stop_consumer
from tenderhub_common.http import ServiceClient
from ui_agent.api import install_errors
from ui_agent.checkpoint import open_checkpointer

from .agent import AgentDeps, build_graph
from .agent_host import build_engine, housekeeping_loop
from .config import get_settings
from .consumers import build_handlers
from .indexing import Indexer
from .insights import InsightService
from .memory import MemoryService
from .providers import ProviderHub
from .routers import admin, agent, chat, insights, memory, voice
from .runtime import build_index, choose_embedder, spawn
from .toolbox import mcp_toolbox_factory
from .vectorstore import VectorStore

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    state = app.state
    cfg = state.settings
    token = cfg.internal_service_token.get_secret_value()
    owned: list[Any] = []
    if getattr(state, "clients", None) is None:
        state.clients = {
            "tender": ServiceClient("tender", cfg.tender_url, token, timeout=30.0),
            "identity": ServiceClient("identity", cfg.identity_url, token, timeout=15.0),
            "document": ServiceClient("document", cfg.document_url, token, timeout=60.0),
        }
        owned += list(state.clients.values())
    if getattr(state, "hub", None) is None:
        state.hub = ProviderHub(cfg)
        owned.append(state.hub)
    state.models = state.hub.models
    state.background = set()
    await choose_embedder(state)  # Bedrock Titan if a probe call works, otherwise Ollama (logged)
    state.vectors = VectorStore(cfg.chroma_dir, state.hub.embedder())
    state.indexer = Indexer(
        state.vectors,
        state.db.sessionmaker,
        state.clients["tender"],
        state.clients["document"],
        cfg.document_url,
        token,
        transport=getattr(state, "document_transport", None),
    )
    owned.append(state.indexer)
    state.insights = InsightService(state.hub, state.clients["tender"], state.clients["identity"])
    if getattr(state, "toolbox_factory", None) is None:
        state.toolbox_factory = mcp_toolbox_factory(f"{cfg.mcp_url}/mcp", token, cfg.tool_timeout_seconds)
    state.graph = build_graph(AgentDeps(cfg, state.hub, state.vectors, state.toolbox_factory))
    state.memory = MemoryService(cfg, state.hub, state.db.sessionmaker, lambda job: spawn(state, job))
    spawn(state, build_index(state.indexer, seed=cfg.seed_knowledge, tenders=cfg.index_on_startup, documents=True))
    stack = AsyncExitStack()
    # UI agent: paused runs wait in Postgres checkpoints (schema uiagent_checkpoints) unless configured for memory.
    checkpoints_url = cfg.database_url if cfg.ui_agent_checkpoints == "postgres" else None
    checkpointer = await stack.enter_async_context(open_checkpointer(checkpoints_url))
    state.agent_engine = build_engine(state, cfg, checkpointer)
    # Its own task (not state.background): it runs until shutdown.
    housekeeping = asyncio.create_task(housekeeping_loop(state.agent_engine))
    consumer = None
    if cfg.consume_events:
        handlers = build_handlers(state.indexer, state.agent_engine)
        consumer = start_consumer(state.bus, "ai", f"ai-{socket.gethostname()}", handlers)
    try:
        yield
    finally:
        if consumer is not None:
            await stop_consumer(*consumer)
        housekeeping.cancel()
        for task in list(state.background):
            task.cancel()
        await asyncio.gather(housekeeping, *state.background, return_exceptions=True)
        await state.agent_engine.host.aclose()
        await stack.aclose()
        for client in owned:
            await client.aclose()


app = create_service_app(
    name="ai",
    settings=settings,
    description="RAG assistant, tender insights, smart search and knowledge base.",
    lifespan=lifespan,
)
app.include_router(insights.router)
app.include_router(chat.router)
app.include_router(voice.router)
app.include_router(memory.router)
app.include_router(admin.router)
app.include_router(agent.router)
install_errors(app)
