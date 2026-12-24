"""OpenAI through the Responses API (streaming, function tools), /v1/embeddings and /v1/audio/transcriptions.

Plain httpx, like the Ollama provider. The Responses API is used rather than Chat Completions because the GPT-6
models only support tool calling there. Requests are sent with `store: false`, so OpenAI keeps no copy of the
conversation for later retrieval. Errors keep OpenAI's error code, never its message or any request content.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import AsyncExitStack
from typing import Any

import anyio
import httpx

from .base import (
    FailureKind,
    Finished,
    Message,
    ProviderError,
    ReasoningDelta,
    StreamEvent,
    TextDelta,
    ToolCall,
    ToolCallsReady,
    ToolSpec,
)

log = logging.getLogger("ai.openai")
ApiKey = Callable[[], str | None]
DEFAULT_BASE_URL = "https://api.openai.com/v1"
# Reasoning models (GPT-5 and later, the o-series) take a reasoning effort and reject a custom temperature.
REASONING_PREFIXES = ("gpt-5", "gpt-6", "o1", "o3", "o4")
LABELS = {
    "gpt-6-luna": "GPT-6 Luna",
    "gpt-6.1-terra": "GPT-6.1 Terra",
    "gpt-6.2-sol": "GPT-6.2 Sol",
    "gpt-6.3-astra": "GPT-6.3 Astra",
    "gpt-5.6-luna": "GPT-5.6 Luna",
    "gpt-5.6-terra": "GPT-5.6 Terra",
    "gpt-5.6-sol": "GPT-5.6 Sol",
    "gpt-4.1": "GPT-4.1",
    "gpt-4.1-mini": "GPT-4.1 mini",
    "gpt-4o": "GPT-4o",
    "gpt-4o-mini": "GPT-4o mini",
}


def is_reasoning_model(model_id: str) -> bool:
    return model_id.startswith(REASONING_PREFIXES)


def model_label(model_id: str) -> str:
    return LABELS.get(model_id, model_id)


def classify(status: int, body: Any, what: str = "chat") -> ProviderError:
    """Map an OpenAI HTTP error to a ProviderError. Only the error code is kept, never the message."""
    error = body.get("error") if isinstance(body, dict) else None
    error = error if isinstance(error, dict) else {}
    code = str(error.get("code") or error.get("type") or f"http_{status}")
    kind: FailureKind
    if status in (401, 403) or code == "insufficient_quota":
        kind = "auth"  # bad key, no access, or no credit left: the same key serves chat and embeddings
    elif status in (400, 404, 422):
        kind = "unavailable"  # unknown model or a parameter this model rejects: a configuration problem
    else:
        kind = "transient"  # rate limits, timeouts, server errors
    label = {
        "embeddings": "OpenAI embeddings are unavailable",
        "transcription": "OpenAI could not transcribe the audio",
    }.get(what, "OpenAI could not answer")
    return ProviderError(f"{label} ({code}).", kind, code)


def _json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None


def to_input(messages: list[Message]) -> list[dict[str, Any]]:
    """Our messages as Responses API input items. Tool calls go back without OpenAI's item ids (the request is
    stateless), each answered by a function_call_output with the same call_id."""
    out: list[dict[str, Any]] = []
    for m in messages:
        if m.role == "tool":
            out.append({"type": "function_call_output", "call_id": m.tool_call_id or "", "output": m.content})
            continue
        if m.content or not m.tool_calls:
            out.append({"role": m.role, "content": m.content})
        for call in m.tool_calls:
            out.append(
                {
                    "type": "function_call",
                    "call_id": call.id,
                    "name": call.name,
                    "arguments": json.dumps(call.arguments),
                }
            )
    return out


def _arguments(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(raw or "{}")
    except TypeError, ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


class OpenAIChat:
    """OpenAI's Responses API. Also serves Azure OpenAI (see AzureOpenAIChat), whose v1 API is the same."""

    name = "openai"
    label = "OpenAI"

    def __init__(
        self,
        api_key: ApiKey,
        *,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = 45.0,
        first_event_timeout: float = 20.0,
        reasoning_effort: str = "low",
        efforts: dict[str, str] | None = None,
        reasoning_token_reserve: int = 4000,
        retry_delay: float = 1.0,
        transport: httpx.AsyncBaseTransport | None = None,
        auth_header: str = "authorization",
        base_models: dict[str, str] | None = None,
    ) -> None:
        self._api_key = api_key
        # "authorization" sends `Bearer <key>`; "api-key" sends Azure's `api-key: <key>` header.
        self._auth_header = auth_header
        # Deployment name -> underlying model (Azure), so reasoning settings follow the real model.
        self.base_models = base_models or {}
        self._base_url = base_url.rstrip("/")
        # `timeout` bounds each wait for the next streamed event; the first event must come sooner.
        self._timeout = httpx.Timeout(timeout, connect=10.0)
        self.first_event_timeout = first_event_timeout
        self._transport = transport
        self.reasoning_effort = reasoning_effort
        self.efforts = efforts or {}
        self.reasoning_token_reserve = reasoning_token_reserve
        self.retry_delay = retry_delay
        self._client: httpx.AsyncClient | None = None
        self._retired: list[httpx.AsyncClient] = []

    def _http(self) -> httpx.AsyncClient:
        """Built on first use, and again after reset(), so a corrected key is read without a restart."""
        if self._client is None:
            key = self._api_key()
            if not key:
                raise ProviderError(f"{self.label} is not configured (no API key).", "auth", "missing_api_key")
            headers = {"api-key": key} if self._auth_header == "api-key" else {"Authorization": f"Bearer {key}"}
            self._client = httpx.AsyncClient(
                base_url=self._base_url, timeout=self._timeout, transport=self._transport, headers=headers
            )
        return self._client

    def reset(self) -> None:
        """Drop the client after an auth failure; the next call reads the key again."""
        client, self._client = self._client, None
        if client is not None:
            self._retired.append(client)  # closed in aclose(); a stream may still be using it

    def effort(self, model_id: str) -> str:
        return self.efforts.get(model_id, self.efforts.get(self.base_model(model_id), self.reasoning_effort))

    def base_model(self, model_id: str) -> str:
        return self.base_models.get(model_id, model_id)

    def payload(
        self,
        *,
        model_id: str,
        system: str,
        messages: list[Message],
        tools: list[ToolSpec] | None,
        temperature: float,
        max_tokens: int,
        reasoning_summary: bool = False,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": model_id,
            "input": to_input(messages),
            "stream": True,
            "store": False,
        }
        if system:
            body["instructions"] = system
        if is_reasoning_model(self.base_model(model_id)):
            effort = self.effort(model_id)
            body["reasoning"] = {"effort": effort}
            if reasoning_summary and effort != "none":
                body["reasoning"]["summary"] = "auto"  # a readable summary of the reasoning, streamed separately
            # Reasoning tokens count against max_output_tokens: keep room for them on top of the answer.
            body["max_output_tokens"] = max_tokens + (0 if effort == "none" else self.reasoning_token_reserve)
        else:
            body["temperature"] = temperature
            body["max_output_tokens"] = max_tokens
        if tools:
            body["tools"] = [
                {"type": "function", "name": t.name, "description": t.description, "parameters": t.input_schema}
                for t in tools
            ]
        return body

    async def stream(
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
    ) -> AsyncIterator[StreamEvent]:
        """One model turn. A transient failure before any output is retried once; after that the router falls
        back to Ollama."""
        body = self.payload(
            model_id=model_id,
            system=system,
            messages=messages,
            tools=tools,
            temperature=temperature,
            max_tokens=max_tokens,
            reasoning_summary=reasoning_summary,
        )
        for attempt in (1, 2):
            started = False
            try:
                async for event in self._stream_once(body):
                    if isinstance(event, (TextDelta, ToolCallsReady)):
                        started = True
                    yield event
                return
            except ProviderError as error:
                if started or error.kind != "transient" or attempt == 2:
                    raise
                log.warning("%s chat failed before answering (%s); retrying once", self.label, error.code)
                await anyio.sleep(self.retry_delay)

    async def _stream_once(self, body: dict[str, Any]) -> AsyncIterator[StreamEvent]:
        calls: list[ToolCall] = []
        emitted = False
        try:
            async with AsyncExitStack() as stack:
                try:
                    with anyio.fail_after(self.first_event_timeout):
                        response = await stack.enter_async_context(self._http().stream("POST", "/responses", json=body))
                except TimeoutError as exc:
                    raise ProviderError("OpenAI did not start answering in time.", "transient", "timeout") from exc
                if response.status_code != 200:
                    await response.aread()
                    error = classify(response.status_code, _json(response))
                    log.warning("%s chat failed: HTTP %s (%s)", self.label, response.status_code, error.code)
                    raise error
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if not data or data == "[DONE]":
                        continue
                    event = json.loads(data)
                    kind = event.get("type", "")
                    if kind == "response.output_text.delta":
                        if text := event.get("delta"):
                            emitted = True
                            yield TextDelta(text)
                    elif kind == "response.reasoning_summary_text.delta":
                        if text := event.get("delta"):
                            yield ReasoningDelta(text)
                    elif kind == "response.reasoning_summary_part.done":
                        yield ReasoningDelta("\n\n")
                    elif kind == "response.output_item.done":
                        item = event.get("item") or {}
                        if item.get("type") == "function_call":
                            calls.append(
                                ToolCall(
                                    str(item.get("call_id") or f"call_{len(calls) + 1}"),
                                    str(item.get("name", "")),
                                    _arguments(item.get("arguments")),
                                )
                            )
                    elif kind in ("response.completed", "response.incomplete"):
                        result = event.get("response") or {}
                        usage = result.get("usage") or {}
                        reason = (result.get("incomplete_details") or {}).get("reason")
                        if not emitted and not calls and reason:
                            raise ProviderError(
                                "OpenAI returned no answer before its output limit.", "transient", str(reason)
                            )
                        if calls:
                            yield ToolCallsReady(calls)
                        yield Finished(
                            int(usage.get("input_tokens") or 0),
                            int(usage.get("output_tokens") or 0),
                            "tool_use" if calls else ("max_tokens" if reason else "end_turn"),
                        )
                        return
                    elif kind in ("response.failed", "error"):
                        failure = (event.get("response") or {}).get("error") or event
                        code = str(failure.get("code") or "response_failed")
                        raise ProviderError(f"OpenAI could not answer ({code}).", "transient", code)
        except httpx.TimeoutException as exc:
            raise ProviderError("OpenAI did not answer in time.", "transient", "timeout") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("OpenAI is not reachable.", "transient", "unreachable") from exc
        raise ProviderError("OpenAI ended the answer early.", "transient", "stream_ended")

    async def aclose(self) -> None:
        for client in [self._client, *self._retired]:
            if client is not None:
                await client.aclose()


class AzureOpenAIChat(OpenAIChat):
    """Azure OpenAI through Microsoft's v1 API: the same Responses API at https://<resource>.openai.azure.com/openai/v1,
    with no api-version, an `api-key` header and deployment names as model ids."""

    name = "azure"
    label = "Azure OpenAI"


def azure_base_url(endpoint: str) -> str:
    """https://my-resource.openai.azure.com (or …/openai/v1) -> https://my-resource.openai.azure.com/openai/v1"""
    base = endpoint.strip().rstrip("/")
    if base.endswith("/openai/v1"):
        return base
    if base.endswith("/openai"):
        return f"{base}/v1"
    return f"{base}/openai/v1"


class OpenAIEmbeddings:
    name = "openai"

    def __init__(
        self,
        api_key: ApiKey,
        model: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = 30.0,
        retries: int = 2,
        retry_delay: float = 1.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.model = model
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout = httpx.Timeout(timeout, connect=10.0)
        self.retries = retries
        self.retry_delay = retry_delay
        self._transport = transport
        self._client: httpx.AsyncClient | None = None

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            key = self._api_key()
            if not key:
                raise ProviderError("OpenAI embeddings are unavailable (no API key).", "auth", "missing_api_key")
            self._client = httpx.AsyncClient(
                base_url=self._base_url,
                timeout=self._timeout,
                transport=self._transport,
                headers={"Authorization": f"Bearer {key}"},
            )
        return self._client

    async def _post(self, batch: list[str]) -> list[list[float]]:
        """One batch, retrying transient failures (timeouts, rate limits, server errors) with a short backoff."""
        for attempt in range(self.retries + 1):
            try:
                response = await self._http().post("/embeddings", json={"model": self.model, "input": batch})
            except httpx.TimeoutException as exc:
                error = ProviderError("OpenAI embeddings timed out.", "transient", "timeout")
                cause: BaseException | None = exc
            except httpx.HTTPError as exc:
                error = ProviderError("OpenAI embeddings are not reachable.", "transient", "unreachable")
                cause = exc
            else:
                if response.status_code == 200:
                    rows = sorted(response.json()["data"], key=lambda row: row["index"])
                    return [row["embedding"] for row in rows]
                error = classify(response.status_code, _json(response), "embeddings")
                cause = None
            if error.kind != "transient" or attempt == self.retries:
                log.warning("OpenAI embeddings failed (%s)", error.code)
                raise error from cause
            await anyio.sleep(self.retry_delay * (attempt + 1))
        raise AssertionError("unreachable")  # pragma: no cover

    async def embed(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for start in range(0, len(texts), 128):
            batch = [t[:8000] or " " for t in texts[start : start + 128]]  # the API rejects empty strings
            out.extend(await self._post(batch))
        return out

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()


# A short hint of the words to expect: it helps the model spell procurement terms and Indian amounts.
TRANSCRIBE_PROMPT = (
    "A question about Indian public procurement: tender, bid, EMD, earnest money deposit, GFR 2017, GeM, CPPP, "
    "corrigendum, BOQ, MSE, pre-bid meeting, technical bid, financial bid, lakh, crore."
)


class OpenAITranscriber:
    """Speech to text for voice questions. The audio and the words are never logged or stored."""

    name = "openai"

    def __init__(
        self,
        api_key: ApiKey,
        model: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        languages: list[str] | None = None,
        prompt: str = TRANSCRIBE_PROMPT,
        timeout: float = 30.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.model = model
        self.languages = languages or []
        self.prompt = prompt
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout = httpx.Timeout(timeout, connect=10.0)
        self._transport = transport
        self._client: httpx.AsyncClient | None = None

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            key = self._api_key()
            if not key:
                raise ProviderError("OpenAI transcription is unavailable (no API key).", "auth", "missing_api_key")
            self._client = httpx.AsyncClient(
                base_url=self._base_url,
                timeout=self._timeout,
                transport=self._transport,
                headers={"Authorization": f"Bearer {key}"},
            )
        return self._client

    def form(self) -> dict[str, Any]:
        data: dict[str, Any] = {"model": self.model, "response_format": "json"}
        if self.prompt:
            data["prompt"] = self.prompt
        if self.languages:
            data["languages[]"] = self.languages
        return data

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str:
        try:
            response = await self._http().post(
                "/audio/transcriptions", data=self.form(), files={"file": (filename, audio, content_type)}
            )
        except httpx.TimeoutException as exc:
            raise ProviderError("OpenAI transcription timed out.", "transient", "timeout") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("OpenAI transcription is not reachable.", "transient", "unreachable") from exc
        if response.status_code != 200:
            error = classify(response.status_code, _json(response), "transcription")
            if error.kind == "auth":
                await self.aclose()  # read the key again next time
            raise error
        body = _json(response)
        text = body.get("text") if isinstance(body, dict) else None
        return text.strip() if isinstance(text, str) else ""

    async def aclose(self) -> None:
        client, self._client = self._client, None
        if client is not None:
            await client.aclose()
