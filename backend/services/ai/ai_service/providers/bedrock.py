"""Amazon Bedrock through the Converse API (streaming, tools) and Titan text embeddings v2.

boto3 is synchronous: the stream is read in a worker thread and handed to the event loop through a queue.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
from collections.abc import AsyncIterator, Callable
from typing import Any

import anyio

from .base import Finished, LLMError, Message, ProviderError, StreamEvent, TextDelta, ToolCall, ToolCallsReady, ToolSpec

log = logging.getLogger("ai.bedrock")
_DONE = object()


Credentials = Callable[[], tuple[str | None, str | None]]

AUTH_CODES = {
    "UnrecognizedClientException",
    "InvalidClientTokenId",
    "AccessDeniedException",
    "ExpiredToken",
    "ExpiredTokenException",
    "InvalidSignatureException",
    "SignatureDoesNotMatch",
    "UnauthorizedException",
    "MissingAuthenticationTokenException",
    "IncompleteSignature",
    "NoCredentialsError",
    "PartialCredentialsError",
    "CredentialRetrievalError",
    "UnauthorizedSSOTokenError",
    "TokenRetrievalError",
}
UNAVAILABLE_CODES = {"ResourceNotFoundException", "ModelNotReadyException", "ModelNotAvailableException"}


def classify(exc: BaseException, what: str = "chat") -> ProviderError:
    """Map a boto3/botocore failure to a ProviderError. Only error codes are kept, never messages."""
    if isinstance(exc, ProviderError):
        return exc
    error = getattr(exc, "response", None)
    error = error.get("Error", {}) if isinstance(error, dict) else {}
    code = str(error.get("Code") or type(exc).__name__)
    if code in AUTH_CODES:
        kind = "auth"
    elif code in UNAVAILABLE_CODES:
        kind = "unavailable"
    elif code == "ValidationException" and any(
        hint in str(error.get("Message", "")).lower()
        for hint in ("model identifier", "on-demand throughput", "inference profile", "model is not")
    ):
        kind, code = "unavailable", "ModelNotAvailable"
    else:
        kind = "transient"  # throttling, timeouts, connection errors, service errors
    label = "Amazon Bedrock embeddings are unavailable" if what == "embeddings" else "Amazon Bedrock could not answer"
    return ProviderError(f"{label} ({code}).", kind, code)  # type: ignore[arg-type]


def _client(service: str, region: str, credentials: Credentials, timeout: float) -> Any:
    import boto3
    from botocore.config import Config

    key_id, secret = credentials()
    config = Config(read_timeout=timeout, connect_timeout=10, retries={"max_attempts": 3, "mode": "standard"})
    return boto3.client(
        service, region_name=region, aws_access_key_id=key_id, aws_secret_access_key=secret, config=config
    )


def to_bedrock_messages(messages: list[Message], system: str, supports_system: bool) -> list[dict[str, Any]]:
    """Bedrock needs alternating roles; tool results travel as a user turn of toolResult blocks."""
    out: list[dict[str, Any]] = []

    def push(role: str, blocks: list[dict[str, Any]]) -> None:
        if out and out[-1]["role"] == role:
            out[-1]["content"].extend(blocks)
        else:
            out.append({"role": role, "content": blocks})

    for m in messages:
        if m.role == "tool":
            push("user", [{"toolResult": {"toolUseId": m.tool_call_id or "", "content": [{"text": m.content}]}}])
        elif m.role == "assistant":
            blocks: list[dict[str, Any]] = [{"text": m.content}] if m.content else []
            blocks += [{"toolUse": {"toolUseId": c.id, "name": c.name, "input": c.arguments}} for c in m.tool_calls]
            push("assistant", blocks or [{"text": "…"}])
        else:
            push("user", [{"text": m.content}])
    while out and out[0]["role"] != "user":  # a conversation must open with the user
        out.pop(0)
    if not supports_system and system and out and out[0]["role"] == "user":
        out[0]["content"].insert(0, {"text": f"Instructions:\n{system}\n\n"})
    return out


class BedrockChat:
    name = "bedrock"

    def __init__(self, region: str, credentials: Credentials, timeout: float = 120.0) -> None:
        self._args = (region, credentials, timeout)
        self._client: Any = None

    def _runtime(self) -> Any:
        if self._client is None:
            self._client = _client("bedrock-runtime", *self._args)
        return self._client

    def reset(self) -> None:
        """Drop the client so the next call re-reads credentials (a fixed key works without a restart)."""
        self._client = None

    def _read(self, request: dict[str, Any], queue: asyncio.Queue[Any], loop: asyncio.AbstractEventLoop) -> None:
        def put(item: Any) -> None:
            loop.call_soon_threadsafe(queue.put_nowait, item)

        try:
            response = self._runtime().converse_stream(**request)
            tool: dict[str, Any] | None = None
            calls: list[ToolCall] = []
            usage = {"inputTokens": 0, "outputTokens": 0}
            stop = "end_turn"
            for event in response["stream"]:
                if "contentBlockStart" in event:
                    start = event["contentBlockStart"].get("start", {})
                    if "toolUse" in start:
                        tool = {"id": start["toolUse"]["toolUseId"], "name": start["toolUse"]["name"], "input": ""}
                elif "contentBlockDelta" in event:
                    delta = event["contentBlockDelta"]["delta"]
                    if "text" in delta:
                        put(TextDelta(delta["text"]))
                    elif "toolUse" in delta and tool is not None:
                        tool["input"] += delta["toolUse"].get("input", "")
                elif "contentBlockStop" in event and tool is not None:
                    try:
                        args = json.loads(tool["input"] or "{}")
                    except ValueError:
                        args = {}
                    calls.append(ToolCall(tool["id"], tool["name"], args if isinstance(args, dict) else {}))
                    tool = None
                elif "messageStop" in event:
                    stop = event["messageStop"].get("stopReason", "end_turn")
                elif "metadata" in event:
                    usage = event["metadata"].get("usage", usage)
            if calls:
                put(ToolCallsReady(calls))
            put(Finished(int(usage.get("inputTokens", 0)), int(usage.get("outputTokens", 0)), stop))
        except Exception as exc:
            put(classify(exc))
        finally:
            put(_DONE)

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
        request: dict[str, Any] = {
            "modelId": model_id,
            "messages": to_bedrock_messages(messages, system, supports_system),
            "inferenceConfig": {"maxTokens": max_tokens, "temperature": temperature},
        }
        if system and supports_system:
            request["system"] = [{"text": system}]
        if tools:
            request["toolConfig"] = {
                "tools": [
                    {
                        "toolSpec": {
                            "name": t.name,
                            "description": t.description,
                            "inputSchema": {"json": t.input_schema},
                        }
                    }
                    for t in tools
                ]
            }
        queue: asyncio.Queue[Any] = asyncio.Queue()
        thread = threading.Thread(target=self._read, args=(request, queue, asyncio.get_running_loop()), daemon=True)
        thread.start()
        while True:
            item = await queue.get()
            if item is _DONE:
                return
            if isinstance(item, LLMError):
                raise item
            yield item


class BedrockEmbeddings:
    name = "bedrock"

    def __init__(self, region: str, credentials: Credentials, model: str, dimensions: int = 1024):
        self.model = model
        self.dimensions = dimensions
        self._args = (region, credentials, 60.0)
        self._client: Any = None

    def _embed_one(self, text: str) -> list[float]:
        if self._client is None:
            self._client = _client("bedrock-runtime", *self._args)
        body = json.dumps({"inputText": text[:30000], "dimensions": self.dimensions, "normalize": True})
        response = self._client.invoke_model(modelId=self.model, body=body)
        return list(json.loads(response["body"].read())["embedding"])

    async def embed(self, texts: list[str]) -> list[list[float]]:
        try:
            return [await anyio.to_thread.run_sync(self._embed_one, t) for t in texts]
        except Exception as exc:
            raise classify(exc, "embeddings") from exc
