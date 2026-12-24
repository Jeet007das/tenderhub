"""Any OpenAI-compatible server through Chat Completions (streaming, function tools): vLLM, LM Studio, LiteLLM,
hosted gateways and others. Most servers implement /chat/completions even when they don't offer the Responses API.

Plain httpx, like the other providers. Errors keep the server's error code, never its message or request content.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import AsyncExitStack
from typing import Any

import anyio
import httpx

from .base import Finished, Message, ProviderError, StreamEvent, TextDelta, ToolCall, ToolCallsReady, ToolSpec
from .openai import classify

log = logging.getLogger("ai.compat")
ApiKey = Callable[[], str | None]


def to_chat_messages(system: str, messages: list[Message]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = [{"role": "system", "content": system}] if system else []
    for m in messages:
        if m.role == "tool":
            out.append({"role": "tool", "tool_call_id": m.tool_call_id or "", "content": m.content})
        elif m.tool_calls:
            out.append(
                {
                    "role": "assistant",
                    "content": m.content or None,
                    "tool_calls": [
                        {
                            "id": c.id,
                            "type": "function",
                            "function": {"name": c.name, "arguments": json.dumps(c.arguments)},
                        }
                        for c in m.tool_calls
                    ],
                }
            )
        else:
            out.append({"role": m.role, "content": m.content})
    return out


def _arguments(raw: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw or "{}")
    except ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


class CompatChat:
    name = "compat"
    label = "OpenAI-compatible server"

    def __init__(
        self,
        api_key: ApiKey,
        *,
        base_url: str,
        timeout: float = 60.0,
        first_event_timeout: float = 30.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout = httpx.Timeout(timeout, connect=10.0)
        self.first_event_timeout = first_event_timeout
        self._transport = transport
        self._client: httpx.AsyncClient | None = None

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            key = self._api_key()
            headers = {"Authorization": f"Bearer {key}"} if key else {}  # local servers often need no key
            self._client = httpx.AsyncClient(
                base_url=self._base_url, timeout=self._timeout, transport=self._transport, headers=headers
            )
        return self._client

    def reset(self) -> None:
        self._client = None

    def payload(
        self,
        *,
        model_id: str,
        system: str,
        messages: list[Message],
        tools: list[ToolSpec] | None,
        temperature: float,
        max_tokens: int,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": model_id,
            "messages": to_chat_messages(system, messages),
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {"name": t.name, "description": t.description, "parameters": t.input_schema},
                }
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
        reasoning_summary: bool = False,  # not part of Chat Completions
    ) -> AsyncIterator[StreamEvent]:
        body = self.payload(
            model_id=model_id,
            system=system,
            messages=messages,
            tools=tools,
            temperature=temperature,
            max_tokens=max_tokens,
        )
        # Tool calls arrive in pieces, keyed by index: id and name first, then the arguments as JSON fragments.
        pending: dict[int, dict[str, str]] = {}
        usage: dict[str, Any] = {}
        finish = ""
        try:
            async with AsyncExitStack() as stack:
                try:
                    with anyio.fail_after(self.first_event_timeout):
                        response = await stack.enter_async_context(
                            self._http().stream("POST", "/chat/completions", json=body)
                        )
                except TimeoutError as exc:
                    message = f"{self.label} did not start answering in time."
                    raise ProviderError(message, "transient", "timeout") from exc
                if response.status_code != 200:
                    await response.aread()
                    try:
                        detail = response.json()
                    except ValueError:
                        detail = None
                    error = classify(response.status_code, detail)
                    log.warning("%s chat failed: HTTP %s (%s)", self.label, response.status_code, error.code)
                    raise error
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if not data or data == "[DONE]":
                        continue
                    chunk = json.loads(data)
                    if chunk.get("usage"):
                        usage = chunk["usage"]
                    for choice in chunk.get("choices") or []:
                        delta = choice.get("delta") or {}
                        if text := delta.get("content"):
                            yield TextDelta(text)
                        for piece in delta.get("tool_calls") or []:
                            slot = pending.setdefault(int(piece.get("index", 0)), {"id": "", "name": "", "args": ""})
                            slot["id"] = piece.get("id") or slot["id"]
                            function = piece.get("function") or {}
                            slot["name"] = function.get("name") or slot["name"]
                            slot["args"] += function.get("arguments") or ""
                        finish = choice.get("finish_reason") or finish
        except httpx.TimeoutException as exc:
            raise ProviderError(f"{self.label} did not answer in time.", "transient", "timeout") from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"{self.label} is not reachable.", "transient", "unreachable") from exc
        calls = [
            ToolCall(slot["id"] or f"call_{index + 1}", slot["name"], _arguments(slot["args"]))
            for index, slot in sorted(pending.items())
            if slot["name"]
        ]
        if calls:
            yield ToolCallsReady(calls)
        yield Finished(
            int(usage.get("prompt_tokens") or 0),
            int(usage.get("completion_tokens") or 0),
            "tool_use" if calls else ("max_tokens" if finish == "length" else "end_turn"),
        )

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
