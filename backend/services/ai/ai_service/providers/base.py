"""Provider-neutral chat and embedding types. Every provider streams the same three events."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol


class LLMError(RuntimeError):
    """The model could not answer (unreachable, timeout, refused). The message is safe to show."""


FailureKind = Literal["auth", "unavailable", "transient"]


class ProviderError(LLMError):
    """A provider failure the router acts on. `kind` picks the circuit-breaker cooldown:
    auth (bad or missing credentials) and unavailable (model not enabled or not found) are long,
    transient (throttling, timeouts, connection errors) is short. `code` is a safe error code, never content."""

    def __init__(self, message: str, kind: FailureKind = "transient", code: str = "") -> None:
        super().__init__(message)
        self.kind: FailureKind = kind
        self.code = code or kind


@dataclass(frozen=True, slots=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True, slots=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass(slots=True)
class Message:
    role: Literal["user", "assistant", "tool"]
    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_call_id: str | None = None
    name: str | None = None


@dataclass(frozen=True, slots=True)
class TextDelta:
    text: str


@dataclass(frozen=True, slots=True)
class ToolCallsReady:
    calls: list[ToolCall]


@dataclass(frozen=True, slots=True)
class ReasoningDelta:
    """A piece of the model's reasoning summary, for providers that offer one (OpenAI's Responses API when asked).
    Shown to the user as "thinking"; never part of the answer."""

    text: str


@dataclass(frozen=True, slots=True)
class Finished:
    input_tokens: int
    output_tokens: int
    stop_reason: str


StreamEvent = TextDelta | ToolCallsReady | ReasoningDelta | Finished


class ChatProvider(Protocol):
    name: str

    def stream(
        self,
        *,
        model_id: str,
        system: str,
        messages: list[Message],
        tools: list[ToolSpec] | None = None,
        temperature: float = 0.2,
        max_tokens: int = 1200,
        supports_system: bool = True,
        reasoning_summary: bool = False,
    ) -> AsyncIterator[StreamEvent]: ...


class EmbeddingProvider(Protocol):
    name: str
    model: str

    async def embed(self, texts: list[str]) -> list[list[float]]: ...


class Transcriber(Protocol):
    name: str
    model: str

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str: ...


async def complete(provider: ChatProvider, **kwargs: Any) -> tuple[str, Finished]:
    """Non-streaming helper: collect the text of one model turn (tools disabled)."""
    parts: list[str] = []
    finished = Finished(0, 0, "end_turn")
    async for event in provider.stream(**kwargs):
        if isinstance(event, TextDelta):
            parts.append(event.text)
        elif isinstance(event, Finished):
            finished = event
    return "".join(parts), finished
