"""Local models through Ollama's HTTP API (/api/chat streaming with tools, /api/embed)."""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from typing import Any

import httpx

from .base import (
    FailureKind,
    Finished,
    Message,
    ProviderError,
    StreamEvent,
    TextDelta,
    ToolCall,
    ToolCallsReady,
    ToolSpec,
)

log = logging.getLogger("ai.ollama")


def _messages(system: str, messages: list[Message]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = [{"role": "system", "content": system}] if system else []
    for m in messages:
        if m.role == "tool":
            out.append({"role": "tool", "content": m.content, "tool_name": m.name or ""})
        elif m.role == "assistant" and m.tool_calls:
            out.append(
                {
                    "role": "assistant",
                    "content": m.content,
                    "tool_calls": [{"function": {"name": c.name, "arguments": c.arguments}} for c in m.tool_calls],
                }
            )
        else:
            out.append({"role": m.role, "content": m.content})
    return out


class OllamaChat:
    name = "ollama"

    def __init__(self, base_url: str, timeout: float = 120.0, transport: httpx.AsyncBaseTransport | None = None):
        self._client = httpx.AsyncClient(
            base_url=base_url, timeout=httpx.Timeout(timeout, connect=5.0), transport=transport
        )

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
        reasoning_summary: bool = False,  # not offered by this provider
    ) -> AsyncIterator[StreamEvent]:
        payload: dict[str, Any] = {
            "model": model_id,
            "messages": _messages(system, messages),
            "stream": True,
            "options": {"temperature": temperature, "num_predict": max_tokens},
        }
        if "qwen3" in model_id or "deepseek-r1" in model_id:
            payload["think"] = False  # answer directly; reasoning traces are slow and not shown
        if tools:
            payload["tools"] = [
                {
                    "type": "function",
                    "function": {"name": t.name, "description": t.description, "parameters": t.input_schema},
                }
                for t in tools
            ]
        calls: list[ToolCall] = []
        try:
            async with self._client.stream("POST", "/api/chat", json=payload) as response:
                if response.status_code != 200:
                    await response.aread()
                    kind: FailureKind = "unavailable" if response.status_code == 404 else "transient"
                    raise ProviderError(
                        f"The local model returned HTTP {response.status_code}.", kind, f"http_{response.status_code}"
                    )
                async for line in response.aiter_lines():
                    if not line.strip():
                        continue
                    chunk = json.loads(line)
                    if chunk.get("error"):
                        raise ProviderError("The local model reported an error.", "transient", "model_error")
                    message = chunk.get("message") or {}
                    if text := message.get("content"):
                        yield TextDelta(text)
                    for raw in message.get("tool_calls") or []:
                        fn = raw.get("function") or {}
                        args = fn.get("arguments") or {}
                        if isinstance(args, str):
                            try:
                                args = json.loads(args)
                            except ValueError:
                                args = {}
                        calls.append(
                            ToolCall(
                                raw.get("id") or f"call_{len(calls) + 1}",
                                str(fn.get("name", "")),
                                args if isinstance(args, dict) else {},
                            )
                        )
                    if chunk.get("done"):
                        if calls:
                            yield ToolCallsReady(calls)
                        yield Finished(
                            int(chunk.get("prompt_eval_count") or 0),
                            int(chunk.get("eval_count") or 0),
                            "tool_use" if calls else str(chunk.get("done_reason") or "stop"),
                        )
                        return
        except httpx.TimeoutException as exc:
            raise ProviderError("The local model did not answer in time.", "transient", "timeout") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("The local model (Ollama) is not reachable.", "transient", "unreachable") from exc

    async def aclose(self) -> None:
        await self._client.aclose()


class OllamaEmbeddings:
    name = "ollama"

    def __init__(
        self, base_url: str, model: str, timeout: float = 60.0, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        self.model = model
        self._client = httpx.AsyncClient(base_url=base_url, timeout=timeout, transport=transport)

    async def embed(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for start in range(0, len(texts), 32):
            batch = [t[:8000] for t in texts[start : start + 32]]
            try:
                response = await self._client.post("/api/embed", json={"model": self.model, "input": batch})
            except httpx.HTTPError as exc:
                raise ProviderError("The local embedding model is not reachable.", "transient", "unreachable") from exc
            if response.status_code != 200:
                raise ProviderError(
                    f"The local embedding model returned HTTP {response.status_code}.",
                    "transient",
                    f"http_{response.status_code}",
                )
            out.extend(response.json()["embeddings"])
        return out

    async def aclose(self) -> None:
        await self._client.aclose()
