"""LLM and embedding providers, the model registry, and the router that falls back from a cloud provider
(OpenAI or Bedrock) to Ollama."""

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
    Transcriber,
)
from .bedrock import BedrockChat, BedrockEmbeddings, classify
from .compat import CompatChat
from .fake import FakeChat, FakeEmbeddings, FakeTranscriber
from .health import ProviderHealth, Status
from .ollama import OllamaChat, OllamaEmbeddings
from .openai import AzureOpenAIChat, OpenAIChat, OpenAIEmbeddings, OpenAITranscriber, azure_base_url, model_label

log = logging.getLogger("ai.providers")
CLOUD = ("openai", "azure", "bedrock", "compat")  # providers that fall back to Ollama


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
    if settings.openai_enabled:
        providers.add("openai")
    if settings.bedrock_enabled:
        providers.add("bedrock")
    if settings.azure_openai_endpoint and azure_deployments(settings):
        providers.add("azure")
    if settings.compat_base_url and compat_model_ids(settings):
        providers.add("compat")
    if settings.ollama_enabled or (settings.llm_provider in CLOUD and settings.ollama_fallback):
        providers.add("ollama")
    return providers


def azure_deployments(settings: Settings) -> dict[str, str]:
    """AZURE_OPENAI_DEPLOYMENTS ("prod-mini=gpt-5-mini,…") as deployment -> model. A bare name is its own model."""
    out: dict[str, str] = {}
    for item in settings.azure_openai_deployments.split(","):
        deployment, _, model = item.partition("=")
        if deployment.strip():
            out[deployment.strip()] = model.strip() or deployment.strip()
    return out


def compat_model_ids(settings: Settings) -> list[str]:
    return list(dict.fromkeys(m.strip() for m in settings.compat_models.split(",") if m.strip()))


def openai_efforts(settings: Settings) -> dict[str, str]:
    """OPENAI_MODEL_EFFORTS ("gpt-6-luna=none,gpt-6.2-sol=low") as a dict."""
    pairs = (item.split("=", 1) for item in settings.openai_model_efforts.split(",") if "=" in item)
    return {model.strip(): effort.strip() for model, effort in pairs if model.strip() and effort.strip()}


def openai_model_ids(settings: Settings) -> list[str]:
    """The chat model first, then the extras, without duplicates or blanks."""
    ids = [settings.openai_chat_model, *settings.openai_extra_models.split(",")]
    return list(dict.fromkeys(i.strip() for i in ids if i.strip()))


def build_models(settings: Settings) -> dict[str, ModelInfo]:
    candidates = [
        *(
            ModelInfo(model_id, model_label(model_id), "openai", model_id, True)
            for model_id in openai_model_ids(settings)
        ),
        *(
            ModelInfo(f"azure-{deployment}", f"{model_label(model)} · Azure", "azure", deployment, True)
            for deployment, model in azure_deployments(settings).items()
        ),
        *(
            ModelInfo(
                f"compat-{model_id}",
                f"{model_id} · {settings.compat_label}",
                "compat",
                model_id,
                settings.compat_supports_tools,
            )
            for model_id in compat_model_ids(settings)
        ),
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
    cloud (OpenAI or Bedrock) call fails before producing output. Nothing talks to a model until it is used."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.models = build_models(settings)
        self.health = {
            "openai": ProviderHealth(
                "OpenAI",
                long_cooldown=settings.openai_retry_after_seconds,
                short_cooldown=settings.openai_transient_retry_seconds,
            ),
            "bedrock": ProviderHealth(
                "Amazon Bedrock",
                long_cooldown=settings.bedrock_retry_after_seconds,
                short_cooldown=settings.bedrock_transient_retry_seconds,
            ),
            "azure": ProviderHealth(
                "Azure OpenAI",
                long_cooldown=settings.azure_retry_after_seconds,
                short_cooldown=settings.azure_transient_retry_seconds,
            ),
            "compat": ProviderHealth(settings.compat_label, long_cooldown=120.0, short_cooldown=20.0),
            "ollama": ProviderHealth("Ollama", long_cooldown=30.0, short_cooldown=15.0),
        }
        self._chat: dict[str, Any] = {}
        self._embedder: Any = None
        self._transcriber: Any = None
        self._retired: list[Any] = []

    # Clients ----------------------------------------------------------------------------------------------
    def _current_settings(self) -> Settings:
        try:
            return type(self.settings)()
        except Exception:
            return self.settings

    def _openai_key(self) -> str | None:
        """Read the key again each time an OpenAI client is (re)built, so a corrected key takes over after the
        breaker's cooldown without a restart."""
        key = self._current_settings().openai_api_key
        return key.get_secret_value() if key else None

    def _azure_key(self) -> str | None:
        key = self._current_settings().azure_openai_api_key
        return key.get_secret_value() if key else None

    def _compat_key(self) -> str | None:
        key = self._current_settings().compat_api_key
        return key.get_secret_value() if key else None

    def _aws_credentials(self) -> tuple[str | None, str | None]:
        """Read the keys again each time a Bedrock client is (re)built, so a corrected key takes over after the
        breaker's cooldown without a restart. Unset keys fall through to boto3's default credential chain."""
        current = self._current_settings()
        key_id, secret = current.aws_access_key_id, current.aws_secret_access_key
        return (key_id.get_secret_value() if key_id else None, secret.get_secret_value() if secret else None)

    def chat(self, provider: str) -> ChatProvider:
        if provider not in self._chat:
            s = self.settings
            if provider == "openai":
                self._chat[provider] = OpenAIChat(
                    self._openai_key,
                    base_url=s.openai_base_url,
                    timeout=s.openai_timeout_seconds,
                    first_event_timeout=s.openai_first_event_timeout_seconds,
                    reasoning_effort=s.openai_reasoning_effort,
                    efforts=openai_efforts(s),
                    reasoning_token_reserve=s.openai_reasoning_token_reserve,
                )
            elif provider == "azure":
                self._chat[provider] = AzureOpenAIChat(
                    self._azure_key,
                    base_url=azure_base_url(s.azure_openai_endpoint),
                    timeout=s.openai_timeout_seconds,
                    first_event_timeout=s.openai_first_event_timeout_seconds,
                    reasoning_effort=s.openai_reasoning_effort,
                    efforts=openai_efforts(s),
                    reasoning_token_reserve=s.openai_reasoning_token_reserve,
                    auth_header="api-key",
                    base_models=azure_deployments(s),
                )
            elif provider == "compat":
                self._chat[provider] = CompatChat(
                    self._compat_key, base_url=s.compat_base_url, timeout=s.llm_timeout_seconds
                )
            elif provider == "bedrock":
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
        """Models to try, in order. An open breaker skips the cloud provider while a fallback exists."""
        fallback = self.fallback_model() if model.provider in CLOUD else None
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
        reasoning_summary: bool = False,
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
                    reasoning_summary=reasoning_summary,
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

    def _openai_embeddings(self) -> OpenAIEmbeddings:
        s = self.settings
        return OpenAIEmbeddings(self._openai_key, s.openai_embedding_model, base_url=s.openai_base_url)

    def _bedrock_embeddings(self) -> BedrockEmbeddings:
        s = self.settings
        return BedrockEmbeddings(s.aws_region, self._aws_credentials, s.bedrock_embedding_model)

    async def probe_embedder(self) -> EmbeddingProvider:
        """Pick the embedding model once (at startup, and again on an admin re-index). Vector sizes differ between
        models, so the choice holds for the whole index: the cloud model (OpenAI or Titan) if a probe call works,
        else Ollama."""
        s = self.settings
        chosen: EmbeddingProvider
        if s.embedding_provider == "fake":
            chosen = FakeEmbeddings()
        elif s.embedding_provider == "ollama":
            chosen = self._ollama_embeddings()
        else:
            provider = s.embedding_provider
            label = "OpenAI" if provider == "openai" else "Bedrock"
            cloud: OpenAIEmbeddings | BedrockEmbeddings = (
                self._openai_embeddings() if provider == "openai" else self._bedrock_embeddings()
            )
            try:
                with anyio.fail_after(s.embedding_probe_timeout_seconds):
                    await cloud.embed(["TenderHub embedding probe"])
                chosen = cloud
            except Exception as exc:
                if isinstance(exc, TimeoutError):
                    error = ProviderError(f"{label} embeddings timed out.", "transient", "timeout")
                elif isinstance(exc, ProviderError):
                    error = exc
                elif provider == "openai":
                    error = ProviderError("OpenAI embeddings are unavailable.", "transient", type(exc).__name__)
                else:
                    error = classify(exc, "embeddings")
                if error.kind == "auth":  # the same key serves chat: skip the provider there too for now
                    self.health[provider].record_failure("auth", error.code)
                close = getattr(cloud, "aclose", None)
                if close is not None:
                    await close()
                if not s.ollama_fallback:
                    raise error from exc
                log.warning("%s embeddings unavailable (%s); using Ollama instead", label, error.code)
                chosen = self._ollama_embeddings()
        log.info("embeddings: provider=%s model=%s", chosen.name, chosen.model)
        return chosen

    def embedder(self) -> EmbeddingProvider:
        """The active embedder (set by probe at startup); a synchronous default for tools and tests."""
        if self._embedder is None:
            s = self.settings
            if s.embedding_provider == "openai":
                self._embedder = self._openai_embeddings()
            elif s.embedding_provider == "bedrock":
                self._embedder = self._bedrock_embeddings()
            elif s.embedding_provider == "ollama":
                self._embedder = self._ollama_embeddings()
            else:
                self._embedder = FakeEmbeddings()
        return self._embedder  # type: ignore[no-any-return]

    def set_embedder(self, embedder: EmbeddingProvider) -> None:
        self._embedder = embedder

    # Speech to text ---------------------------------------------------------------------------------------
    def transcriber(self) -> Transcriber | None:
        """Speech to text for voice questions, or None when TRANSCRIBE_PROVIDER is "off"."""
        s = self.settings
        if s.transcribe_provider == "off":
            return None
        if self._transcriber is None:
            if s.transcribe_provider == "openai":
                languages = [code.strip() for code in s.transcribe_languages.split(",") if code.strip()]
                self._transcriber = OpenAITranscriber(
                    self._openai_key,
                    s.openai_transcribe_model,
                    base_url=s.openai_base_url,
                    languages=languages,
                    timeout=s.transcribe_timeout_seconds,
                )
            else:
                self._transcriber = FakeTranscriber()
        return self._transcriber  # type: ignore[no-any-return]

    def set_transcriber(self, transcriber: Transcriber) -> None:
        self._transcriber = transcriber

    def retire(self, embedder: EmbeddingProvider) -> None:
        """Keep a replaced embedder until shutdown: requests already running may still use it."""
        self._retired.append(embedder)

    async def aclose(self) -> None:
        for client in [*self._chat.values(), self._embedder, self._transcriber, *self._retired]:
            close = getattr(client, "aclose", None)
            if close is not None:
                await close()
