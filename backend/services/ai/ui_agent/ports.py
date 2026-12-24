"""The small interfaces (ports) the engine uses. A host application fills them with its own adapters: TenderHub's AI
service puts its ProviderHub behind ModelPort and its MCP client behind DataPort (ai_service/agent_host.py).

The engine never imports a vendor SDK or the host's code. Models are asked for by role (router, planner, executor,
healer), so changing a role from OpenAI to Azure OpenAI, Bedrock or a local model is configuration only.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

Role = Literal["router", "planner", "executor", "healer", "guard"]


@dataclass(frozen=True, slots=True)
class Tool:
    name: str
    description: str
    schema: dict[str, Any]


@dataclass(frozen=True, slots=True)
class Call:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass(slots=True)
class Msg:
    role: Literal["user", "assistant", "tool"]
    content: str = ""
    calls: list[Call] = field(default_factory=list)
    call_id: str | None = None
    name: str | None = None


# What a model turn streams back.
@dataclass(frozen=True, slots=True)
class Text:
    text: str


@dataclass(frozen=True, slots=True)
class Reasoning:
    text: str


@dataclass(frozen=True, slots=True)
class Calls:
    calls: list[Call]


@dataclass(frozen=True, slots=True)
class Usage:
    model: str  # the model key that answered (after any fallback)
    input_tokens: int
    output_tokens: int


ModelEvent = Text | Reasoning | Calls | Usage


class ModelPort(Protocol):
    def model_for(self, role: Role) -> str:
        """The model key this role uses now."""
        ...

    def supports_tools(self, role: Role) -> bool: ...

    def stream(
        self,
        role: Role,
        *,
        system: str,
        messages: list[Msg],
        tools: list[Tool] | None = None,
        max_tokens: int = 1500,
        reasoning_summary: bool = False,
    ) -> AsyncIterator[ModelEvent]: ...


class DataPort(Protocol):
    """Read-only lookups for the planner (the agent writes only through the UI). Results are untrusted text."""

    tools: list[Tool]

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]: ...


class BrowserPort(Protocol):
    """A browser the agent drives in the user's own tab (TenderHub: Playwright MCP attached to the admin's Chrome
    through the Playwright Extension). Calls are browser tool calls by name; results are (text, ok). `connected` is
    False until a call has gone through in the current browser session (the first one may wait for the user to
    approve the connection)."""

    @property
    def connected(self) -> bool: ...

    async def call(self, tool: str, arguments: dict[str, Any], *, seconds: float = 30.0) -> tuple[str, bool]: ...


class AnswerPort(Protocol):
    """Plain questions go to the host's normal chat answer (RAG). Yields ("token", text), ("citations", list),
    ("ui", resource) for each chart or table shown, ("usage", {model, input_tokens, output_tokens})."""

    def stream(self, message: str) -> AsyncIterator[tuple[str, Any]]: ...


@dataclass(frozen=True, slots=True)
class Actor:
    """Who the run is for, as the host authenticated them."""

    user_id: uuid.UUID
    email: str
    name: str
    roles: tuple[str, ...]
    session_id: str  # the login session
    org_name: str | None = None


@dataclass(frozen=True, slots=True)
class Access:
    """What the host decided about the caller. `reason` says why the agent isn't available: "api_token",
    "permission" or "feature" (the engine adds "disabled", "blocked" and "origin")."""

    actor: Actor
    reason: str | None = None
    is_admin: bool = False


class HostPort(Protocol):
    """Everything the engine needs from the application that serves it (see ai_service/agent_host.py)."""

    async def access(self, request: Any) -> Access:
        """Authenticate the request (raise the host's 401 if not signed in) and report the agent access."""
        ...

    def models(self, request: Any, model_key: str | None) -> ModelPort: ...

    def data(self, request: Any) -> Callable[[], AbstractAsyncContextManager[DataPort]]: ...

    def answer(self, request: Any, actor: Actor, chat_id: uuid.UUID, model_key: str | None) -> AnswerPort: ...

    async def open_chat(self, actor: Actor, chat_id: uuid.UUID | None, first_message: str) -> uuid.UUID:
        """The chat this run belongs to (created when chat_id is None). Raise the host's 404 if not the actor's."""
        ...

    async def context(self, actor: Actor, chat_id: uuid.UUID) -> tuple[list[dict[str, str]], list[str]]:
        """(recent chat history as [{role, content}], long-term memories about the user)."""
        ...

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
    ) -> None: ...

    def ticket(self, actor: Actor, run_id: uuid.UUID, tab_id: str) -> tuple[str, int]:
        """A signed run ticket the tab sends as X-Agent-Run while the run is active, and its lifetime (s)."""
        ...

    def client_ip(self, request: Any) -> str: ...

    def browser(self) -> BrowserPort | None:
        """The browser executor's port, or None to run every action in the tab (app actions)."""
        ...
