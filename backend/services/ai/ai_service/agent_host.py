"""TenderHub's side of the UI agent: the adapters that plug the engine (ui_agent/) into this service.

- ModelPort: ProviderHub, one model key per role (UI_AGENT_MODELS), so OpenAI, Azure OpenAI, Bedrock, an
  OpenAI-compatible server or Ollama can each serve any role.
- DataPort: the MCP server's read-only tools, called with the user's own token, plus the knowledge base.
- AnswerPort: the normal RAG chat graph, for plain questions in agent mode.
- Chats: runs are written into the same ai.chat_sessions / ai.chat_messages as normal chat.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import uuid
from collections.abc import AsyncGenerator, AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, AsyncExitStack, asynccontextmanager
from typing import Any

from sqlalchemy import select
from tenderhub_common import agent_ticket
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.security import Principal, client_ip, principal_from_token
from ui_agent.budget import Budget
from ui_agent.guards import InjectionGuard, prompt_guard_classifier
from ui_agent.ledger import Ledger
from ui_agent.ports import (
    Access,
    Actor,
    BrowserPort,
    Call,
    Calls,
    ModelEvent,
    Msg,
    Reasoning,
    Role,
    Text,
    Tool,
    Usage,
)
from ui_agent.service import Engine, EngineConfig

from .agent import Turn, run_turn
from .browser_mcp import PlaywrightMcp
from .config import Settings
from .models import ChatMessage, ChatSession
from .providers import Answering, ModelInfo, ProviderHub
from .providers.base import Finished, Message, ReasoningDelta, TextDelta, ToolCall, ToolCallsReady, ToolSpec
from .settings_store import load_settings
from .toolbox import EmptyToolbox

log = logging.getLogger("ai.ui_agent")
ROLES: tuple[Role, ...] = ("router", "planner", "executor", "healer", "guard")
KNOWLEDGE = Tool(
    "knowledge_search",
    "Search TenderHub's procurement knowledge base (GFR rules, EMD, MSE and Make in India, how-tos). Returns short "
    "passages.",
    {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]},
)


def parse_roles(spec: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in spec.split(","):
        role, _, key = item.partition("=")
        if role.strip() and key.strip():
            out[role.strip()] = key.strip()
    return out


# ---- models -------------------------------------------------------------------------------------------------------
class HubModels:
    def __init__(self, hub: ProviderHub, roles: dict[str, str], fallback_key: str | None = None) -> None:
        self.hub = hub
        self.roles = roles
        self.fallback_key = fallback_key

    def info(self, role: Role) -> ModelInfo:
        models = self.hub.models
        for key in (self.roles.get(role), self.roles.get("executor"), self.fallback_key):
            if key and key in models:
                return models[key]
        return next(iter(models.values()))

    def model_for(self, role: Role) -> str:
        return self.info(role).key

    def supports_tools(self, role: Role) -> bool:
        return self.info(role).supports_tools

    async def stream(
        self,
        role: Role,
        *,
        system: str,
        messages: list[Msg],
        tools: list[Tool] | None = None,
        max_tokens: int = 1500,
        reasoning_summary: bool = False,
    ) -> AsyncIterator[ModelEvent]:
        info = self.info(role)
        answered = info
        converted = [
            Message(m.role, m.content, [ToolCall(c.id, c.name, c.arguments) for c in m.calls], m.call_id, m.name)
            for m in messages
        ]
        specs = [ToolSpec(t.name, t.description, t.schema) for t in tools or []]
        async for event in self.hub.stream(
            info,
            system=system,
            messages=converted,
            tools=specs or None,
            temperature=0.1,
            max_tokens=max_tokens,
            reasoning_summary=reasoning_summary,
        ):
            if isinstance(event, Answering):
                answered = event.model
            elif isinstance(event, TextDelta):
                yield Text(event.text)
            elif isinstance(event, ReasoningDelta):
                yield Reasoning(event.text)
            elif isinstance(event, ToolCallsReady):
                yield Calls([Call(c.id, c.name, c.arguments) for c in event.calls])
            elif isinstance(event, Finished):
                yield Usage(answered.key, event.input_tokens, event.output_tokens)


# ---- data ---------------------------------------------------------------------------------------------------------
class HubData:
    def __init__(self, box: Any, allowed: set[str], vectors: Any) -> None:
        self.box = box
        self.vectors = vectors
        self.tools = [
            Tool(t.name, t.description, t.input_schema) for t in box.tools if not allowed or t.name in allowed
        ]
        if vectors is not None:
            self.tools.append(KNOWLEDGE)

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]:
        if name == "knowledge_search":
            return await self._knowledge(str(arguments.get("query") or ""))
        if name not in {t.name for t in self.tools}:
            return "This lookup isn't available.", False
        result: tuple[str, bool] = await self.box.call(name, arguments)
        return result

    async def _knowledge(self, query: str) -> tuple[str, bool]:
        if not query.strip():
            return "Give a query.", False
        try:
            async with asyncio.timeout(10):
                found = await self.vectors.query_many(query[:500], [("knowledge", 4, None)])
        except Exception as exc:
            return f"The knowledge base isn't reachable ({type(exc).__name__}).", False
        hits = found[0] if found else []
        items = [
            {"title": str(h.metadata.get("title") or h.metadata.get("filename") or ""), "text": h.text[:700]}
            for h in hits
        ]
        return json.dumps(items, ensure_ascii=False), True


# ---- answers ------------------------------------------------------------------------------------------------------
class HubAnswer:
    def __init__(self, state: Any, principal: Principal, bearer: str, chat_id: uuid.UUID, model_key: str | None):
        self.state, self.principal, self.bearer = state, principal, bearer
        self.chat_id, self.model_key = chat_id, model_key

    async def stream(self, message: str) -> AsyncIterator[tuple[str, Any]]:
        state = self.state
        async with state.db.sessionmaker() as db:
            chat = await db.get(ChatSession, self.chat_id)
            ai = await load_settings(db, state.models)
            history = await state.memory.history(db, chat) if chat else []
            facts = await state.memory.facts(db, self.principal.user_id)
        if history and history[-1].role == "user" and history[-1].content == message:
            history = history[:-1]  # the engine saved this message already
        model = ai.model(self.model_key or (chat.model_key if chat else None))
        if model is None:
            yield "token", "No AI model is enabled. Ask an administrator to enable one."
            return
        turn = Turn(
            self.principal,
            self.bearer,
            message,
            history,
            model,
            ai,
            None,
            summary=chat.summary if chat else None,
            memories=facts,
        )
        final: dict[str, Any] = {}
        spoke = False
        async for name, data in run_turn(state.graph, turn):
            if name == "token":
                spoke = True
                yield "token", data["text"]
            elif name == "citations":
                yield "citations", data.get("items") or []
            elif name == "ui":
                yield "ui", data["item"]
            elif name == "_final":
                final = data
        if not spoke and final.get("answer"):
            yield "token", final["answer"]  # e.g. only a chart was shown: its description is the answer
        usage = final.get("usage") or {}
        answered = (final.get("answered") or {}).get("model_key") or model.key
        yield (
            "usage",
            {
                "model": answered,
                "input_tokens": usage.get("input_tokens", 0),
                "output_tokens": usage.get("output_tokens", 0),
            },
        )
        if final.get("answer"):
            state.memory.after_turn(
                chat_id=self.chat_id,
                user_id=self.principal.user_id,
                question=message,
                answer=final["answer"],
                model=ai.model(None) or model,
            )


# ---- the host -----------------------------------------------------------------------------------------------------
class TenderHubHost:
    def __init__(self, state: Any, settings: Settings) -> None:
        self.state = state
        self.settings = settings
        self.roles = parse_roles(settings.ui_agent_models)
        self.allowed_tools = {t.strip() for t in settings.ui_agent_data_tools.split(",") if t.strip()}
        self.playwright = (
            PlaywrightMcp(settings.ui_agent_playwright_url) if settings.ui_agent_executor == "playwright" else None
        )

    async def access(self, request: Any) -> Access:
        header = request.headers.get("authorization", "")
        scheme, _, token = header.partition(" ")
        if scheme.lower() != "bearer" or not token:
            raise AppError(401, "unauthorized", "Sign in to continue.")
        principal = principal_from_token(request, token.strip())
        request.state.principal = principal
        request.state.access_token = token.strip()
        actor = Actor(
            principal.user_id,
            principal.email,
            principal.name,
            tuple(sorted(principal.roles)),
            principal.session_id,
            principal.org_name,
        )
        reason: str | None = None
        if principal.via != "session":
            reason = "api_token"
        elif not principal.has("ai.ui_agent"):
            reason = "permission"
        else:
            feature = (await self.state.features.snapshot()).get("ui_agent")
            if feature is None or not feature.allows(principal):  # strict: unknown means off
                reason = "feature"
        return Access(actor, reason, principal.is_admin)

    def models(self, request: Any, model_key: str | None) -> Any:
        override = getattr(self.state, "agent_models", None)  # tests script the models
        if override is not None:
            return override
        return HubModels(self.state.hub, self.roles, model_key)

    def data(self, request: Any) -> Callable[[], AbstractAsyncContextManager[Any]]:
        bearer = str(request.state.access_token)
        state, allowed = self.state, self.allowed_tools

        @asynccontextmanager
        async def open_data() -> AsyncGenerator[HubData]:
            async with AsyncExitStack() as stack:
                try:
                    box = await stack.enter_async_context(state.toolbox_factory(bearer))
                except Exception as exc:
                    log.warning("agent data tools unavailable: %s", type(exc).__name__)
                    box = EmptyToolbox()
                yield HubData(box, allowed, getattr(state, "vectors", None))

        return open_data

    def answer(self, request: Any, actor: Actor, chat_id: uuid.UUID, model_key: str | None) -> HubAnswer:
        return HubAnswer(self.state, request.state.principal, str(request.state.access_token), chat_id, model_key)

    async def open_chat(self, actor: Actor, chat_id: uuid.UUID | None, first_message: str) -> uuid.UUID:
        title = next(iter(first_message.strip().splitlines()), "")[:80] or "New chat"
        async with self.state.db.sessionmaker() as db:
            if chat_id is not None:
                chat = await db.get(ChatSession, chat_id)
                if chat is None or chat.user_id != actor.user_id:
                    raise not_found("Chat")
                if chat.message_count == 0 and chat.title in ("", "New chat"):
                    chat.title = title
                    await db.commit()
                return chat.id
            chat = ChatSession(user_id=actor.user_id, user_email=actor.email, title=title)
            db.add(chat)
            await db.commit()
            return chat.id

    async def context(self, actor: Actor, chat_id: uuid.UUID) -> tuple[list[dict[str, str]], list[str]]:
        async with self.state.db.sessionmaker() as db:
            rows = list(
                (
                    await db.scalars(
                        select(ChatMessage)
                        .where(ChatMessage.session_id == chat_id, ChatMessage.status == "ok")
                        .order_by(ChatMessage.created_at.desc())
                        .limit(6)
                    )
                ).all()
            )
            facts = await self.state.memory.facts(db, actor.user_id)
        history = [{"role": m.role, "content": m.content} for m in reversed(rows)]
        return history, facts

    async def save_message(
        self,
        chat_id: uuid.UUID,
        *,
        role: str,
        content: str,
        message_id: uuid.UUID | None = None,
        tool_calls: list[dict[str, Any]] | None = None,
        citations: list[dict[str, Any]] | None = None,
        model_key: str | None = None,
        input_tokens: int = 0,
        output_tokens: int = 0,
        status: str = "ok",
        ui: list[dict[str, Any]] | None = None,
    ) -> None:
        async with self.state.db.sessionmaker() as db:
            if message_id is not None and await db.get(ChatMessage, message_id) is not None:
                return  # already written (each run's answer is saved once)
            db.add(
                ChatMessage(
                    id=message_id or uuid.uuid4(),
                    session_id=chat_id,
                    role=role,
                    content=content[:20000],
                    tool_calls=tool_calls or [],
                    citations=citations or [],
                    ui=ui or [],
                    model_key=(model_key or None),
                    status=status,
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                )
            )
            chat = await db.get(ChatSession, chat_id)
            if chat is not None:
                chat.message_count += 1
            await db.commit()

    def ticket(self, actor: Actor, run_id: uuid.UUID, tab_id: str) -> tuple[str, int]:
        ttl = self.settings.ui_agent_ticket_ttl_seconds
        token = self.settings.internal_service_token.get_secret_value()
        ticket = agent_ticket.issue(
            token,
            run_id=str(run_id),
            user_id=str(actor.user_id),
            session_id=actor.session_id,
            tab_id=tab_id,
            ttl_seconds=ttl,
        )
        return ticket, ttl

    def client_ip(self, request: Any) -> str:
        return client_ip(request)

    def browser(self) -> BrowserPort | None:
        override = getattr(self.state, "agent_browser", None)  # tests
        return override if override is not None else self.playwright

    async def aclose(self) -> None:
        if self.playwright is not None:
            await self.playwright.aclose()


def engine_config(settings: Settings) -> EngineConfig:
    secret = settings.internal_service_token.get_secret_value().encode()
    return EngineConfig(
        enabled=settings.ui_agent_enabled,
        allowed_origins=tuple(o.strip().rstrip("/") for o in settings.ui_agent_allowed_origins.split(",") if o.strip()),
        budget=Budget(
            settings.ui_agent_run_budget_usd, settings.ui_agent_day_budget_usd, settings.ui_agent_max_actions
        ),
        prices=settings.ui_agent_prices,
        communication=settings.ui_agent_communication,
        pack_dir=settings.ui_agent_pack_dir,
        pow_hmac_key=hmac.new(secret, b"tenderhub-ui-agent-pow-v1", hashlib.sha256).hexdigest(),
        session_hours=settings.ui_agent_session_hours,
        retention_days=settings.ui_agent_retention_days,
        browser_connect_seconds=settings.ui_agent_browser_connect_seconds,
        browser_group=settings.ui_agent_browser_group,
        planner_max_tokens=settings.ui_agent_planner_max_tokens,
    )


def build_engine(state: Any, settings: Settings, checkpointer: Any) -> Engine:
    classifier = prompt_guard_classifier() if settings.ui_agent_injection_classifier == "prompt_guard" else None
    host = TenderHubHost(state, settings)
    ledger = Ledger(state.db.sessionmaker, session_hours=settings.ui_agent_session_hours)
    return Engine(engine_config(settings), host, ledger, checkpointer, state.redis, InjectionGuard(classifier))


async def housekeeping_loop(engine: Engine, every_seconds: float = 300.0) -> None:
    """Close abandoned runs every few minutes and purge records past the retention period."""
    while True:
        try:
            await engine.housekeeping()
        except Exception:
            log.exception("agent housekeeping failed")
        await asyncio.sleep(every_seconds)
