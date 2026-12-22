"""LLM and embedding providers, the model registry, and the router that falls back from Bedrock to Ollama."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

import anyio

from ..config import Settings
from .base import (
    ChatProvider,
    EmbeddingProvider,
    Finished,
    LLMError,
    Message,
    ProviderError,
    StreamEvent,
    TextDelta,
    ToolCallsReady,
    ToolSpec,
)
from .bedrock import BedrockChat, BedrockEmbeddings, classify
from .fake import FakeChat, FakeEmbeddings
from .health import ProviderHealth, Status
from .ollama import OllamaChat, OllamaEmbeddings

log = logging.getLogger("ai.providers")


@dataclass(frozen=True, slots=True)
class ModelInfo:
    key: str
    label: str
    provider: str
    model_id: str
    supports_tools: bool
    supports_system: bool = True

    def public(self, default_key: str | None, status: Status = "ok") -> dict[str, Any]:
        return {
            "key": self.key,
            "label": self.label,
            "provider": self.provider,
            "supports_tools": self.supports_tools,
            "is_default": self.key == default_key,
            "status": status,
        }


@dataclass(frozen=True, slots=True)
class Answering:
    """Emitted by ProviderHub.stream before a model's first event: which model is actually answering."""

    model: ModelInfo
    fallback: bool


def available_providers(settings: Settings) -> set[str]:
    providers: set[str] = {settings.llm_provider}
    if settings.bedrock_enabled:
        providers.add("bedrock")
    if settings.ollama_enabled or (settings.llm_provider == "bedrock" and settings.ollama_fallback):
        providers.add("ollama")
    return providers


def build_models(settings: Settings) -> dict[str, ModelInfo]:
    candidates = [
        ModelInfo("claude-sonnet-4-5", "Claude Sonnet 4.5", "bedrock", settings.bedrock_model_claude_sonnet_4_5, True),
        ModelInfo("mistral-large", "Mistral Large", "bedrock", settings.bedrock_model_mistral_large, True),
        ModelInfo("mistral-7b", "Mistral 7B Instruct", "bedrock", settings.bedrock_model_mistral_7b, False, False),
        ModelInfo("qwen3-14b", f"{settings.ollama_chat_model} (local)", "ollama", settings.ollama_chat_model, True),
        ModelInfo("fake", "Test model", "fake", "fake", True),
    ]
    providers = available_providers(settings)
    ordered = sorted(
        (m for m in candidates if m.provider in providers and m.model_id),
        key=lambda m: m.provider != settings.llm_provider,
    )
    return {m.key: m for m in ordered}


class ProviderHub:
    """Creates provider clients lazily and routes chat: the chosen model first, then the Ollama fallback when a
    Bedrock call fails before producing output. Nothing talks to a model until it is used."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.models = build_models(settings)
        self.health = {
            "bedrock": ProviderHealth(
                "Amazon Bedrock",
                long_cooldown=settings.bedrock_retry_after_seconds,
                short_cooldown=settings.bedrock_transient_retry_seconds,
            ),
            "ollama": ProviderHealth("Ollama", long_cooldown=30.0, short_cooldown=15.0),
        }
        self._chat: dict[str, Any] = {}
        self._embedder: Any = None
        self._retired: list[Any] = []

    # Clients ----------------------------------------------------------------------------------------------
    def _aws_credentials(self) -> tuple[str | None, str | None]:
        """Read the keys again each time a Bedrock client is (re)built, so a corrected key takes over after the
        breaker's cooldown without a restart. Unset keys fall through to boto3's default credential chain."""
        try:
            current = type(self.settings)()
        except Exception:
            current = self.settings
        key_id, secret = current.aws_access_key_id, current.aws_secret_access_key
        return (key_id.get_secret_value() if key_id else None, secret.get_secret_value() if secret else None)

    def chat(self, provider: str) -> ChatProvider:
        if provider not in self._chat:
            s = self.settings
            if provider == "bedrock":
                self._chat[provider] = BedrockChat(s.aws_region, self._aws_credentials, s.llm_timeout_seconds)
            elif provider == "ollama":
                self._chat[provider] = OllamaChat(s.ollama_base_url, s.llm_timeout_seconds)
            else:
                self._chat[provider] = FakeChat()
        return self._chat[provider]  # type: ignore[no-any-return]

    def set_chat(self, provider: str, chat: ChatProvider) -> None:
        self._chat[provider] = chat

    # Routing ----------------------------------------------------------------------------------------------
    def fallback_model(self) -> ModelInfo | None:
        if not self.settings.ollama_fallback:
            return None
        return next((m for m in self.models.values() if m.provider == "ollama"), None)

    def status(self, model: ModelInfo) -> Status:
        health = self.health.get(model.provider)
        return health.status() if health else "ok"

    def chain(self, model: ModelInfo) -> list[ModelInfo]:
        """Models to try, in order. An open breaker skips Bedrock while a fallback exists."""
        fallback = self.fallback_model() if model.provider == "bedrock" else None
        health = self.health.get(model.provider)
        chain = [model] if fallback is None or health is None or health.available() else []
        if fallback is not None and fallback.key != model.key:
            chain.append(fallback)
        return chain

    async def stream(
        self,
        model: ModelInfo,
        *,
        system: str,
        messages: list[Message],
        tools: list[ToolSpec] | None = None,
        temperature: float = 0.2,
        max_tokens: int = 1200,
    ) -> AsyncIterator[StreamEvent | Answering]:
        """Stream one model turn. A failure before any output moves on to the fallback; a failure after output
        has been streamed is raised as LLMError (the answer is never silently switched midway)."""
        chain = self.chain(model)
        for index, candidate in enumerate(chain):
            health = self.health.get(candidate.provider)
            announced = emitted = False
            try:
                async for event in self.chat(candidate.provider).stream(
                    model_id=candidate.model_id,
                    system=system,
                    messages=messages,
                    tools=tools if candidate.supports_tools else None,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    supports_system=candidate.supports_system,
                ):
                    if not announced:
                        announced = True
                        yield Answering(candidate, candidate.key != model.key)
                    if isinstance(event, (TextDelta, ToolCallsReady)):
                        emitted = True
                    yield event
            except LLMError as exc:
                error = exc if isinstance(exc, ProviderError) else ProviderError(str(exc))
                if health is not None:
                    health.record_failure(error.kind, error.code)
                if error.kind == "auth":
                    reset = getattr(self._chat.get(candidate.provider), "reset", None)
                    if reset is not None:
                        reset()
                if emitted:
                    raise LLMError("The model stopped in the middle of its answer. Please try again.") from exc
                if index == len(chain) - 1:
                    raise
                continue
            if health is not None:
                health.record_success()
            return

    async def complete(
        self, model: ModelInfo, *, system: str, messages: list[Message], temperature: float, max_tokens: int
    ) -> tuple[str, Finished, ModelInfo]:
        """Non-streaming helper (tools off): the text, the usage and the model that answered."""
        parts: list[str] = []
        finished = Finished(0, 0, "end_turn")
        answered = model
        async for event in self.stream(
            model, system=system, messages=messages, temperature=temperature, max_tokens=max_tokens
        ):
            if isinstance(event, Answering):
                answered = event.model
            elif isinstance(event, TextDelta):
                parts.append(event.text)
            elif isinstance(event, Finished):
                finished = event
        return "".join(parts), finished, answered

    # Embeddings -------------------------------------------------------------------------------------------
    def _ollama_embeddings(self) -> OllamaEmbeddings:
        return OllamaEmbeddings(self.settings.ollama_base_url, self.settings.ollama_embedding_model)

    def _bedrock_embeddings(self) -> BedrockEmbeddings:
        s = self.settings
        return BedrockEmbeddings(s.aws_region, self._aws_credentials, s.bedrock_embedding_model)

    async def probe_embedder(self) -> EmbeddingProvider:
        """Pick the embedding model once (at startup, and again on an admin re-index). Vector sizes differ between
        models, so the choice holds for the whole index: Titan if a probe call works, else Ollama."""
        s = self.settings
        chosen: EmbeddingProvider
        if s.embedding_provider == "fake":
            chosen = FakeEmbeddings()
        elif s.embedding_provider == "ollama":
            chosen = self._ollama_embeddings()
        else:
            bedrock = self._bedrock_embeddings()
            try:
                with anyio.fail_after(s.embedding_probe_timeout_seconds):
                    await bedrock.embed(["TenderHub embedding probe"])
                chosen = bedrock
            except Exception as exc:
                if isinstance(exc, TimeoutError):
                    error = ProviderError("Bedrock embeddings timed out.", "transient", "timeout")
                else:
                    error = classify(exc, "embeddings")
                if error.kind == "auth":  # the same keys serve chat: skip Bedrock there too for now
                    self.health["bedrock"].record_failure("auth", error.code)
                if not s.ollama_fallback:
                    raise error from exc
                log.warning("Bedrock embeddings unavailable (%s); using Ollama instead", error.code)
                chosen = self._ollama_embeddings()
        log.info("embeddings: provider=%s model=%s", chosen.name, chosen.model)
        return chosen

    def embedder(self) -> EmbeddingProvider:
        """The active embedder (set by probe at startup); a synchronous default for tools and tests."""
        if self._embedder is None:
            s = self.settings
            if s.embedding_provider == "bedrock":
                self._embedder = self._bedrock_embeddings()
            elif s.embedding_provider == "ollama":
                self._embedder = self._ollama_embeddings()
            else:
                self._embedder = FakeEmbeddings()
        return self._embedder  # type: ignore[no-any-return]

    def set_embedder(self, embedder: EmbeddingProvider) -> None:
        self._embedder = embedder

    def retire(self, embedder: EmbeddingProvider) -> None:
        """Keep a replaced embedder until shutdown: requests already running may still use it."""
        self._retired.append(embedder)

    async def aclose(self) -> None:
        for client in [*self._chat.values(), self._embedder, *self._retired]:
            close = getattr(client, "aclose", None)
            if close is not None:
                await close()
