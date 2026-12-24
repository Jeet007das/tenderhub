"""AG-UI-style events. Every event the engine emits is a plain dict with "type"; the API layer sends it as an SSE
event named after the type. Keeping the encoding here means a change in the AG-UI protocol touches one module."""

from __future__ import annotations

import json
import re
from typing import Any

RUN_STARTED = "RUN_STARTED"
RUN_FINISHED = "RUN_FINISHED"
RUN_ERROR = "RUN_ERROR"
STEP_STARTED = "STEP_STARTED"
STEP_FINISHED = "STEP_FINISHED"
REASONING = "REASONING_MESSAGE_CONTENT"
TEXT_START = "TEXT_MESSAGE_START"
TEXT_CONTENT = "TEXT_MESSAGE_CONTENT"
TEXT_END = "TEXT_MESSAGE_END"
STATE_SNAPSHOT = "STATE_SNAPSHOT"
TOOL_START = "TOOL_CALL_START"
TOOL_ARGS = "TOOL_CALL_ARGS"
TOOL_END = "TOOL_CALL_END"
TOOL_RESULT = "TOOL_CALL_RESULT"
CUSTOM = "CUSTOM"

SECRET_KEYS = re.compile(r"pass(word)?|secret|token|api[_-]?key|otp|pin$|cvv|aadhaar|pan$", re.IGNORECASE)


def event(type_: str, /, **data: Any) -> dict[str, Any]:
    return {"type": type_, **data}


def log(level: str, text: str, step_id: str | None = None) -> dict[str, Any]:
    value: dict[str, Any] = {"level": level, "text": text[:500]}
    if step_id:
        value["step_id"] = step_id
    return event(CUSTOM, name="log", value=value)


def masked(value: Any, depth: int = 0) -> Any:
    """Arguments as shown in logs and the activity panel: secret-looking keys hidden, long text shortened."""
    if depth > 4:
        return "…"
    if isinstance(value, dict):
        return {
            k: ("••••" if SECRET_KEYS.search(str(k)) else masked(v, depth + 1)) for k, v in list(value.items())[:60]
        }
    if isinstance(value, list):
        return [masked(v, depth + 1) for v in value[:30]]
    if isinstance(value, str) and len(value) > 300:
        return value[:300] + "…"
    return value


def tool_call(
    call_id: str, name: str, kind: str, label: str, args: dict[str, Any], step_id: str | None = None
) -> list[dict[str, Any]]:
    start = event(TOOL_START, tool_call_id=call_id, tool_call_name=name, kind=kind, label=label[:200])
    if step_id:
        start["step_id"] = step_id
    return [
        start,
        event(TOOL_ARGS, tool_call_id=call_id, delta=json.dumps(masked(args), ensure_ascii=False, default=str)[:4000]),
        event(TOOL_END, tool_call_id=call_id),
    ]


def tool_result(call_id: str, ok: bool, content: Any, duration_ms: int | None) -> dict[str, Any]:
    text = content if isinstance(content, str) else json.dumps(masked(content), ensure_ascii=False, default=str)
    return event(TOOL_RESULT, tool_call_id=call_id, ok=ok, content=text[:2000], duration_ms=duration_ms)


def sse(item: dict[str, Any]) -> dict[str, str]:
    """For sse-starlette: the event name is the AG-UI type, the data is the JSON event."""
    return {"event": str(item["type"]), "data": json.dumps(item, ensure_ascii=False, default=str)}
