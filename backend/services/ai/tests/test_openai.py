"""OpenAI is the default provider; Ollama takes over when it fails. No real OpenAI or Ollama calls are made."""

import json

import anyio
import httpx
import pytest
from ai_service.config import Settings
from ai_service.providers import ProviderHub, build_models
from ai_service.providers.base import Message, ProviderError, TextDelta, ToolCall, ToolCallsReady, ToolSpec
from ai_service.providers.fake import FakeChat
from ai_service.providers.ollama import OllamaEmbeddings
from ai_service.providers.openai import OpenAIChat, OpenAIEmbeddings, OpenAITranscriber, classify, to_input

from .test_fallback import Clock, ScriptedChat, collect

KEY = "sk-test-not-a-real-key"
TOOL = ToolSpec("search_tenders", "Search tenders", {"type": "object", "properties": {"query": {"type": "string"}}})


def openai_settings(**extra) -> Settings:
    values = {
        "llm_provider": "openai",  # the test environment sets fake providers; ask for OpenAI explicitly
        "embedding_provider": "openai",
        "openai_api_key": KEY,
        "ollama_chat_model": "qwen3:14b",
    }
    return Settings(_env_file=None, **(values | extra))


def sse(*events: dict) -> bytes:
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


def completed(input_tokens=11, output_tokens=7, **extra) -> dict:
    return {"type": "response.completed", "response": {"usage": {"input_tokens": input_tokens,
            "output_tokens": output_tokens}, **extra}}  # fmt: skip


def chat_with(handler) -> OpenAIChat:
    return OpenAIChat(lambda: KEY, transport=httpx.MockTransport(handler))


async def run(chat: OpenAIChat, model_id: str = "gpt-6-luna", **kwargs) -> list:
    args = {"model_id": model_id, "system": "Be brief.", "messages": [Message("user", "Roads in Pune?")]}
    return [e async for e in chat.stream(**(args | kwargs))]


def test_defaults_are_openai_with_ollama_fallback():
    defaults = Settings.model_fields
    assert defaults["llm_provider"].default == "openai" and defaults["embedding_provider"].default == "openai"
    assert defaults["openai_chat_model"].default == "gpt-6-luna"
    assert defaults["openai_embedding_model"].default == "text-embedding-3-small"
    hub = ProviderHub(openai_settings(bedrock_model_claude_sonnet_4_5="anthropic.claude"))
    assert list(hub.models) == ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra", "qwen3-14b"]  # Bedrock is opt-in
    assert hub.models["gpt-6-luna"].label == "GPT-6 Luna" and hub.models["gpt-6-luna"].supports_tools
    assert [m.key for m in hub.chain(hub.models["gpt-6.2-sol"])] == ["gpt-6.2-sol", "qwen3-14b"]
    assert hub.chain(hub.models["qwen3-14b"]) == [hub.models["qwen3-14b"]]


def test_registry_options():
    custom = build_models(
        openai_settings(openai_chat_model="gpt-6.1-terra", openai_extra_models=" gpt-6.1-terra, ,gpt-5.6-terra")
    )
    assert list(custom) == ["gpt-6.1-terra", "gpt-5.6-terra", "qwen3-14b"]
    with_bedrock = build_models(openai_settings(bedrock_enabled=True, bedrock_model_claude_sonnet_4_5="a.claude"))
    assert list(with_bedrock)[-2:] == ["claude-sonnet-4-5", "qwen3-14b"]
    assert list(build_models(openai_settings(ollama_fallback=False))) == ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra"]
    bedrock_default = build_models(
        openai_settings(llm_provider="bedrock", openai_enabled=True, bedrock_model_claude_sonnet_4_5="a.claude")
    )
    assert next(iter(bedrock_default)) == "claude-sonnet-4-5" and "gpt-6-luna" in bedrock_default


async def test_stream_text_and_tool_calls():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["auth"] = request.headers["authorization"]
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        call = {
            "type": "function_call",
            "call_id": "call_9",
            "name": "search_tenders",
            "arguments": '{"query":"roads"}',
        }
        body = sse(
            {"type": "response.created", "response": {}},
            {"type": "response.output_text.delta", "delta": "Checking "},
            {"type": "response.output_text.delta", "delta": "tenders."},
            {"type": "response.output_item.done", "item": call},
            completed(),
        )
        return httpx.Response(200, content=body, headers={"content-type": "text/event-stream"})

    events = await run(chat_with(handler), tools=[TOOL])
    assert "".join(e.text for e in events if isinstance(e, TextDelta)) == "Checking tenders."
    calls = next(e for e in events if isinstance(e, ToolCallsReady)).calls
    assert calls == [ToolCall("call_9", "search_tenders", {"query": "roads"})]
    assert events[-1].input_tokens == 11 and events[-1].output_tokens == 7 and events[-1].stop_reason == "tool_use"
    body = seen["body"]
    assert seen["url"] == "https://api.openai.com/v1/responses" and seen["auth"] == f"Bearer {KEY}"
    assert body["model"] == "gpt-6-luna" and body["stream"] is True and body["store"] is False
    assert body["instructions"] == "Be brief." and body["input"] == [{"role": "user", "content": "Roads in Pune?"}]
    assert body["reasoning"] == {"effort": "low"} and "temperature" not in body  # reasoning models reject it
    assert body["max_output_tokens"] == 1200 + 4000
    assert body["tools"] == [
        {"type": "function", "name": "search_tenders", "description": "Search tenders", "parameters": TOOL.input_schema}
    ]


async def test_older_models_get_temperature_not_reasoning():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.update(json.loads(request.content))
        return httpx.Response(200, content=sse({"type": "response.output_text.delta", "delta": "Hi"}, completed()))

    events = await run(chat_with(handler), model_id="gpt-4.1-mini", temperature=0.3, max_tokens=500)
    assert seen["temperature"] == 0.3 and seen["max_output_tokens"] == 500 and "reasoning" not in seen
    assert events[-1].stop_reason == "end_turn"


def test_messages_become_responses_input_items():
    call = ToolCall("call_1", "search_tenders", {"query": "roads"})
    items = to_input(
        [
            Message("user", "Find roads"),
            Message("assistant", "", tool_calls=[call]),
            Message("tool", "<tool_result>1 tender</tool_result>", tool_call_id="call_1", name="search_tenders"),
            Message("assistant", "Found one."),
        ]
    )
    assert items == [
        {"role": "user", "content": "Find roads"},
        {"type": "function_call", "call_id": "call_1", "name": "search_tenders", "arguments": '{"query": "roads"}'},
        {"type": "function_call_output", "call_id": "call_1", "output": "<tool_result>1 tender</tool_result>"},
        {"role": "assistant", "content": "Found one."},
    ]


@pytest.mark.parametrize(
    ("status", "code", "kind"),
    [
        (401, "invalid_api_key", "auth"),
        (403, "unsupported_country_region_territory", "auth"),
        (429, "insufficient_quota", "auth"),
        (429, "rate_limit_exceeded", "transient"),
        (404, "model_not_found", "unavailable"),
        (400, "unsupported_value", "unavailable"),
        (500, "server_error", "transient"),
        (503, None, "transient"),
    ],
)
def test_classify_openai_errors(status, code, kind):
    error = classify(status, {"error": {"code": code, "message": "secret prompt text"}})
    assert error.kind == kind and error.code == (code or f"http_{status}")
    assert "secret prompt text" not in str(error)


async def test_http_error_and_failed_stream_raise_provider_errors():
    def unauthorized(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"code": "invalid_api_key", "message": "Incorrect API key"}})

    with pytest.raises(ProviderError) as info:
        await run(chat_with(unauthorized))
    assert info.value.kind == "auth" and info.value.code == "invalid_api_key"

    def failed(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=sse({"type": "response.failed", "response": {"error": {"code": "x"}}}))

    with pytest.raises(ProviderError) as info:
        await run(chat_with(failed))
    assert info.value.kind == "transient" and info.value.code == "x"

    def out_of_tokens(request: httpx.Request) -> httpx.Response:
        incomplete = {
            "type": "response.incomplete",
            "response": {"incomplete_details": {"reason": "max_output_tokens"}},
        }
        return httpx.Response(200, content=sse(incomplete))

    with pytest.raises(ProviderError) as info:
        await run(chat_with(out_of_tokens))
    assert info.value.code == "max_output_tokens"

    with pytest.raises(ProviderError) as info:
        await run(OpenAIChat(lambda: None))
    assert info.value.kind == "auth" and info.value.code == "missing_api_key"


async def test_openai_failure_falls_back_to_ollama():
    hub = ProviderHub(openai_settings())
    clock = Clock()
    hub.health["openai"].clock = clock
    openai = ScriptedChat(ProviderError("OpenAI could not answer.", "auth", "insufficient_quota"))
    hub.set_chat("openai", openai)
    hub.set_chat("ollama", FakeChat())
    answering, text = await collect(hub, "gpt-6-luna")
    assert answering.fallback is True and answering.model.key == "qwen3-14b" and text
    assert hub.health["openai"].snapshot() == {"status": "unavailable", "error": "insufficient_quota",
                                               "retry_in_seconds": 300}  # fmt: skip
    answering, _ = await collect(hub, "gpt-6-luna")
    assert openai.calls == 1 and answering.model.key == "qwen3-14b"  # the breaker skips OpenAI for now
    clock.now += 301
    openai.error = None
    answering, text = await collect(hub, "gpt-6-luna")
    assert answering.fallback is False and text == "bedrock answer" and hub.status(hub.models["gpt-6-luna"]) == "ok"


async def test_embeddings_batch_and_keep_order():
    requests: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        requests.append(body)
        rows = [{"index": i, "embedding": [float(len(text))]} for i, text in enumerate(body["input"])]
        return httpx.Response(200, json={"data": list(reversed(rows))})

    embedder = OpenAIEmbeddings(lambda: KEY, "text-embedding-3-small", transport=httpx.MockTransport(handler))
    texts = ["a" * (i % 5 + 1) for i in range(130)] + [""]
    vectors = await embedder.embed(texts)
    assert [len(r["input"]) for r in requests] == [128, 3] and requests[0]["model"] == "text-embedding-3-small"
    assert vectors == [[float(len(t) or 1)] for t in texts]  # in order; the empty text was sent as " "


async def test_probe_falls_back_to_ollama_embeddings_and_marks_openai():
    def quota(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"code": "insufficient_quota"}})

    hub = ProviderHub(openai_settings())
    hub._openai_embeddings = lambda: OpenAIEmbeddings(  # type: ignore[method-assign]
        lambda: KEY, "text-embedding-3-small", transport=httpx.MockTransport(quota)
    )
    chosen = await hub.probe_embedder()
    assert isinstance(chosen, OllamaEmbeddings)
    assert hub.health["openai"].status() == "unavailable"  # chat skips OpenAI too: same key, no credit

    strict = ProviderHub(openai_settings(ollama_fallback=False))
    strict._openai_key = lambda: None  # type: ignore[method-assign]
    with pytest.raises(ProviderError) as info:
        await strict.probe_embedder()
    assert info.value.code == "missing_api_key"


def test_per_model_reasoning_effort():
    from ai_service.providers import openai_efforts

    assert openai_efforts(openai_settings()) == {"gpt-6-luna": "none"}
    assert openai_efforts(openai_settings(openai_model_efforts=" gpt-6.2-sol = medium ,bad, =x")) == {
        "gpt-6.2-sol": "medium"
    }
    chat = OpenAIChat(lambda: KEY, efforts={"gpt-6-luna": "none"})
    args = {"system": "", "messages": [], "tools": None, "temperature": 0.2, "max_tokens": 900}
    fast = chat.payload(model_id="gpt-6-luna", **args)
    assert fast["reasoning"] == {"effort": "none"} and fast["max_output_tokens"] == 900  # no reasoning reserve
    other = chat.payload(model_id="gpt-6.2-sol", **args)
    assert other["reasoning"] == {"effort": "low"} and other["max_output_tokens"] == 900 + 4000


async def test_chat_retries_once_before_any_output():
    calls = {"n": 0}

    def flaky(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(503, json={"error": {"code": "server_error"}})
        return httpx.Response(200, content=sse({"type": "response.output_text.delta", "delta": "Hi"}, completed()))

    chat = OpenAIChat(lambda: KEY, retry_delay=0, transport=httpx.MockTransport(flaky))
    events = await run(chat)
    assert calls["n"] == 2 and [e.text for e in events if isinstance(e, TextDelta)] == ["Hi"]

    calls["n"] = 0

    def unauthorized(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(401, json={"error": {"code": "invalid_api_key"}})

    with pytest.raises(ProviderError):
        await run(OpenAIChat(lambda: KEY, retry_delay=0, transport=httpx.MockTransport(unauthorized)))
    assert calls["n"] == 1  # a bad key is not retried


async def test_chat_gives_up_quickly_when_openai_does_not_start():
    calls = {"n": 0}

    async def stalled(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        await anyio.sleep(5)
        return httpx.Response(200, content=sse(completed()))

    chat = OpenAIChat(lambda: KEY, first_event_timeout=0.05, retry_delay=0, transport=httpx.MockTransport(stalled))
    with anyio.fail_after(2):
        with pytest.raises(ProviderError) as info:
            await run(chat)
    assert info.value.code == "timeout" and calls["n"] == 2


async def test_embeddings_retry_transient_errors_only():
    statuses = iter([500, 429, 200])

    def flaky(request: httpx.Request) -> httpx.Response:
        status = next(statuses)
        if status != 200:
            return httpx.Response(status, json={"error": {"code": "rate_limit_exceeded" if status == 429 else None}})
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0]}]})

    embedder = OpenAIEmbeddings(lambda: KEY, "m", retry_delay=0, transport=httpx.MockTransport(flaky))
    assert await embedder.embed(["x"]) == [[1.0]]

    calls = {"n": 0}

    def no_credit(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(429, json={"error": {"code": "insufficient_quota"}})

    embedder = OpenAIEmbeddings(lambda: KEY, "m", retry_delay=0, transport=httpx.MockTransport(no_credit))
    with pytest.raises(ProviderError) as info:
        await embedder.embed(["x"])
    assert info.value.code == "insufficient_quota" and calls["n"] == 1

    def timing_out(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    embedder = OpenAIEmbeddings(lambda: KEY, "m", retries=1, retry_delay=0, transport=httpx.MockTransport(timing_out))
    with pytest.raises(ProviderError) as info:
        await embedder.embed(["x"])
    assert info.value.code == "timeout"


async def test_query_many_embeds_the_question_once(tmp_path):
    from ai_service.providers.fake import FakeEmbeddings
    from ai_service.vectorstore import VectorStore

    class Counting(FakeEmbeddings):
        calls = 0

        async def embed(self, texts):
            Counting.calls += 1
            return await super().embed(texts)

    store = VectorStore(tmp_path / "chroma", Counting())
    await store.upsert("tenders", ["t1"], ["road works in Pune"], [{"kind": "tender"}])
    await store.upsert("knowledge", ["k1"], ["EMD is earnest money"], [{"kind": "knowledge"}])
    Counting.calls = 0
    tenders, documents, knowledge = await store.query_many(
        "road works", [("tenders", 3, None), ("documents", 3, None), ("knowledge", 3, None)]
    )
    assert Counting.calls == 1 and [h.id for h in tenders] == ["t1"] and documents == [] and len(knowledge) == 1


async def test_transcriber_sends_audio_model_and_language_hints():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers["authorization"]
        seen["body"] = request.read()
        return httpx.Response(200, json={"text": "  EMD for road tenders?  ", "usage": {"seconds": 3}})

    transcriber = OpenAITranscriber(
        lambda: KEY, "gpt-transcribe", languages=["en", "hi"], transport=httpx.MockTransport(handler)
    )
    assert await transcriber.transcribe(b"RIFF-audio", "question.webm", "audio/webm") == "EMD for road tenders?"
    body = seen["body"]
    assert seen["url"] == "https://api.openai.com/v1/audio/transcriptions" and seen["auth"] == f"Bearer {KEY}"
    assert b'name="model"\r\n\r\ngpt-transcribe' in body and b'name="response_format"\r\n\r\njson' in body
    assert body.count(b'name="languages[]"') == 2 and b'filename="question.webm"' in body
    assert b"Content-Type: audio/webm" in body and b"RIFF-audio" in body and b"GFR 2017" in body
    await transcriber.aclose()


async def test_transcriber_errors_keep_only_the_code():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"code": "invalid_api_key", "message": "Incorrect key sk-..."}})

    transcriber = OpenAITranscriber(lambda: KEY, "gpt-transcribe", transport=httpx.MockTransport(handler))
    with pytest.raises(ProviderError) as caught:
        await transcriber.transcribe(b"audio", "question.webm", "audio/webm")
    assert caught.value.kind == "auth" and caught.value.code == "invalid_api_key" and "sk-" not in str(caught.value)
    with pytest.raises(ProviderError) as caught:
        await OpenAITranscriber(lambda: None, "gpt-transcribe").transcribe(b"audio", "q.webm", "audio/webm")
    assert caught.value.code == "missing_api_key"


def test_hub_transcriber_follows_the_setting():
    hub = ProviderHub(openai_settings(transcribe_provider="openai", transcribe_languages=" en, hi ,"))
    transcriber = hub.transcriber()
    assert isinstance(transcriber, OpenAITranscriber) and transcriber is hub.transcriber()
    assert transcriber.model == "gpt-transcribe" and transcriber.languages == ["en", "hi"]
    assert ProviderHub(openai_settings(transcribe_provider="off")).transcriber() is None
    assert "languages[]" not in OpenAITranscriber(lambda: KEY, "gpt-transcribe").form()
