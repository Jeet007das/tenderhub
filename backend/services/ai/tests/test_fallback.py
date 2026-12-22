"""Bedrock is the default; Ollama takes over when Bedrock fails. No real AWS or Ollama calls are made."""

import pytest
from ai_service.config import Settings
from ai_service.main import app
from ai_service.models import ChatMessage
from ai_service.providers import Answering, ProviderHub
from ai_service.providers.base import LLMError, Message, ProviderError, TextDelta
from ai_service.providers.bedrock import BedrockEmbeddings, classify
from ai_service.providers.fake import FakeChat, FakeEmbeddings
from ai_service.providers.ollama import OllamaEmbeddings
from ai_service.vectorstore import VectorStore
from botocore.exceptions import ClientError, EndpointConnectionError, NoCredentialsError
from sqlalchemy import select
from tenderhub_common.testing import auth_headers, make_principal

from .conftest import parse_sse

USER = make_principal(permissions=("ai.chat", "ai.settings", "ai.kb_manage"))


def bedrock_settings(**extra) -> Settings:
    values = {
        "llm_provider": "bedrock",
        "embedding_provider": "bedrock",
        "bedrock_model_claude_sonnet_4_5": "anthropic.claude-sonnet-4-5",
        "bedrock_model_mistral_large": "",
        "bedrock_model_mistral_7b": "",
        "ollama_chat_model": "qwen3:14b",
    }
    return Settings(_env_file=None, **(values | extra))


def client_error(code: str, message: str = "") -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": message}}, "ConverseStream")


class ScriptedChat:
    """A chat provider that fails (optionally after some text) or answers, and counts its calls."""

    def __init__(self, error: Exception | None = None, before_error: str = "", text: str = "bedrock answer"):
        self.error, self.before_error, self.text, self.calls = error, before_error, text, 0

    async def stream(self, **kwargs):
        self.calls += 1
        if self.before_error:
            yield TextDelta(self.before_error)
        if self.error is not None:
            raise self.error
        yield TextDelta(self.text)


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def hub_with(bedrock: ScriptedChat, ollama=None, **extra) -> tuple[ProviderHub, Clock]:
    hub = ProviderHub(bedrock_settings(**extra))
    clock = Clock()
    hub.health["bedrock"].clock = clock
    hub.set_chat("bedrock", bedrock)
    hub.set_chat("ollama", ollama or FakeChat())
    return hub, clock


async def collect(hub: ProviderHub, key: str = "claude-sonnet-4-5"):
    events = [e async for e in hub.stream(hub.models[key], system="s", messages=[Message("user", "What is EMD?")])]
    answering = [e for e in events if isinstance(e, Answering)]
    text = "".join(e.text for e in events if isinstance(e, TextDelta))
    return answering[-1] if answering else None, text


def test_registry_defaults_to_bedrock_with_ollama_fallback():
    hub = ProviderHub(bedrock_settings())
    assert list(hub.models) == ["claude-sonnet-4-5", "qwen3-14b"]
    assert hub.fallback_model().key == "qwen3-14b"
    only_ollama = ProviderHub(bedrock_settings(llm_provider="ollama"))
    assert list(only_ollama.models) == ["qwen3-14b"] and only_ollama.chain(only_ollama.models["qwen3-14b"])
    defaults = Settings.model_fields
    assert defaults["llm_provider"].default == "bedrock" and defaults["embedding_provider"].default == "bedrock"


@pytest.mark.parametrize(
    ("error", "kind"),
    [
        (client_error("UnrecognizedClientException"), "auth"),
        (client_error("InvalidClientTokenId"), "auth"),
        (client_error("AccessDeniedException"), "auth"),
        (client_error("ExpiredTokenException"), "auth"),
        (NoCredentialsError(), "auth"),
        (client_error("ResourceNotFoundException"), "unavailable"),
        (client_error("ValidationException", "The provided model identifier is invalid."), "unavailable"),
        (client_error("ValidationException", "messages: field required"), "transient"),
        (client_error("ThrottlingException"), "transient"),
        (EndpointConnectionError(endpoint_url="https://bedrock-runtime.us-east-1.amazonaws.com"), "transient"),
    ],
)
def test_classify_bedrock_errors(error, kind):
    assert classify(error).kind == kind


async def test_auth_failure_falls_back_to_ollama():
    bedrock = ScriptedChat(ProviderError("Amazon Bedrock could not answer.", "auth", "InvalidClientTokenId"))
    hub, _ = hub_with(bedrock)
    answering, text = await collect(hub)
    assert answering.model.key == "qwen3-14b" and answering.fallback is True
    assert text.startswith("Answer about: What is EMD?") and bedrock.calls == 1
    assert hub.status(hub.models["claude-sonnet-4-5"]) == "unavailable"
    assert hub.health["bedrock"].snapshot()["retry_in_seconds"] == 300


async def test_breaker_skips_bedrock_until_cooldown_then_retries():
    bedrock = ScriptedChat(ProviderError("x", "auth", "InvalidClientTokenId"))
    hub, clock = hub_with(bedrock)
    await collect(hub)
    clock.now += 200
    answering, _ = await collect(hub)
    assert bedrock.calls == 1 and answering.model.key == "qwen3-14b"  # skipped: no failed round-trip
    clock.now += 101
    bedrock.error = None  # the key was fixed
    answering, text = await collect(hub)
    assert bedrock.calls == 2 and answering.model.key == "claude-sonnet-4-5" and answering.fallback is False
    assert text == "bedrock answer" and hub.status(hub.models["claude-sonnet-4-5"]) == "ok"


async def test_transient_errors_use_the_short_cooldown():
    bedrock = ScriptedChat(ProviderError("x", "transient", "ThrottlingException"))
    hub, clock = hub_with(bedrock)
    await collect(hub)
    clock.now += 29
    await collect(hub)
    assert bedrock.calls == 1
    clock.now += 2
    await collect(hub)
    assert bedrock.calls == 2


async def test_no_switch_after_tokens_were_streamed():
    bedrock = ScriptedChat(ProviderError("x", "transient", "ModelStreamErrorException"), before_error="Partial ")
    ollama = ScriptedChat(text="ollama answer")
    hub, _ = hub_with(bedrock, ollama)
    with pytest.raises(LLMError, match="middle of its answer"):
        await collect(hub)
    assert ollama.calls == 0


async def test_explicit_ollama_choice_and_disabled_fallback():
    bedrock = ScriptedChat(ProviderError("x", "auth", "InvalidClientTokenId"))
    hub, _ = hub_with(bedrock)
    answering, _ = await collect(hub, "qwen3-14b")
    assert answering.fallback is False and bedrock.calls == 0
    strict, _ = hub_with(ScriptedChat(ProviderError("x", "auth", "InvalidClientTokenId")), ollama_fallback=False)
    assert "qwen3-14b" not in strict.models
    with pytest.raises(ProviderError):
        await collect(strict)


async def test_embedder_is_chosen_by_startup_probe(monkeypatch):
    async def refused(self, texts):
        raise classify(client_error("UnrecognizedClientException"), "embeddings")

    monkeypatch.setattr(BedrockEmbeddings, "embed", refused)
    hub = ProviderHub(bedrock_settings())
    chosen = await hub.probe_embedder()
    assert isinstance(chosen, OllamaEmbeddings) and chosen.model == "nomic-embed-text"
    assert hub.health["bedrock"].status() == "unavailable"  # the same keys serve chat
    await chosen.aclose()

    async def works(self, texts):
        return [[0.1] * 1024 for _ in texts]

    monkeypatch.setattr(BedrockEmbeddings, "embed", works)
    chosen = await ProviderHub(bedrock_settings()).probe_embedder()
    assert isinstance(chosen, BedrockEmbeddings) and chosen.model == "amazon.titan-embed-text-v2:0"


class OtherFake(FakeEmbeddings):
    model = "nomic-embed-text:latest"


async def test_collections_are_kept_per_embedding_model(tmp_path):
    vectors = VectorStore(tmp_path, FakeEmbeddings())
    await vectors.upsert("tenders", ["t1"], ["road works"], [{"status": "published"}])
    assert vectors.collection_name("tenders") == "tenders__fake"
    vectors.set_embedder(OtherFake())
    assert vectors.collection_name("tenders") == "tenders__nomic" and await vectors.count("tenders") == 0
    vectors.set_embedder(FakeEmbeddings())
    assert await vectors.count("tenders") == 1  # the first index was left intact


def use_bedrock_models(bedrock: ScriptedChat) -> None:
    hub = app.state.hub
    replacement = ProviderHub(bedrock_settings())
    hub.models = replacement.models
    hub.settings = replacement.settings
    app.state.models = hub.models
    hub.set_chat("bedrock", bedrock)
    hub.set_chat("ollama", FakeChat())


async def test_chat_falls_back_and_reports_the_model(client, db):
    use_bedrock_models(ScriptedChat(ProviderError("x", "auth", "InvalidClientTokenId")))
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={}, headers=headers)).json()["id"]
    r = await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "What is EMD?"}, headers=headers)
    done = parse_sse(r.text)[-1]
    assert done[0] == "done"
    assert done[1]["model_key"] == "qwen3-14b" and done[1]["provider"] == "ollama" and done[1]["fallback"] is True
    async with db.sessionmaker() as session:
        answer = await session.scalar(select(ChatMessage).where(ChatMessage.role == "assistant"))
        assert answer.model_key == "qwen3-14b"
    models = (await client.get("/ai/models", headers=headers)).json()
    assert [(m["key"], m["is_default"], m["status"]) for m in models] == [
        ("claude-sonnet-4-5", True, "unavailable"),
        ("qwen3-14b", False, "ok"),
    ]
    usage = (await client.get("/ai/admin/usage", headers=headers)).json()
    assert usage["by_model"] == [{"model_key": "qwen3-14b", "messages": 1}]
    stats = (await client.get("/ai/kb/stats", headers=headers)).json()
    assert stats["providers"]["bedrock"]["status"] == "unavailable" and stats["providers"]["bedrock"]["error"]


async def test_chat_reports_an_error_when_every_provider_fails(client):
    use_bedrock_models(ScriptedChat(ProviderError("x", "auth", "InvalidClientTokenId")))
    app.state.hub.set_chat("ollama", ScriptedChat(ProviderError("Ollama is not reachable.", "transient", "x")))
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={}, headers=headers)).json()["id"]
    r = await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "What is EMD?"}, headers=headers)
    events = parse_sse(r.text)
    assert events[-1] == ("error", {"code": "llm_unavailable", "message": "Ollama is not reachable."})
    stored = (await client.get(f"/ai/chat/sessions/{sid}/messages", headers=headers)).json()
    assert stored[-1]["status"] == "error"
