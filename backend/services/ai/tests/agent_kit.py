"""Test doubles for the UI agent: scripted models, a fake data port, a small app manifest, and a PoW solver."""

from __future__ import annotations

import base64
import json
from collections.abc import AsyncGenerator, AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

from ui_agent.ports import Call, Calls, Msg, Reasoning, Text, Tool, Usage

MODEL_OF = {"router": "gpt-6-luna", "planner": "gpt-6.2-sol", "executor": "gpt-6-luna", "healer": "gpt-6-luna"}

MANIFEST: dict[str, Any] = {
    "app": "tenderhub",
    "routes": [
        {"id": "dashboard", "path": "/dashboard", "title": "Dashboard"},
        {
            "id": "tenders",
            "path": "/tenders",
            "title": "Explore tenders",
            "query": {"q": "search text", "state": "state codes, comma-separated"},
        },
        {"id": "tenders.detail", "path": "/tenders/:id", "title": "Tender"},
        {"id": "watchlist", "path": "/watchlist", "title": "Watchlist"},
        {"id": "manage.tenders.new", "path": "/manage/tenders/new", "title": "New tender"},
        {"id": "admin.admins", "path": "/admin/admins", "title": "Administrators"},
    ],
    "forms": [
        {
            "id": "tender_wizard",
            "title": "Tender wizard",
            "route_ids": ["manage.tenders.new"],
            "fields": [
                {"name": "title", "label": "Title", "type": "string", "required": True, "step": "basics"},
                {"name": "estimated_value", "label": "Estimated value", "type": "number", "step": "values"},
                {"name": "state_code", "label": "State", "type": "string", "options_source": "list_states"},
                {"name": "contact_password", "label": "Password", "type": "string"},
            ],
        }
    ],
    "actions": [
        {"id": "tender.save_draft", "label": "Save draft", "route_ids": ["manage.tenders.new"]},
        {"id": "tender.publish", "label": "Publish", "route_ids": ["manage.tenders.edit"]},
        {"id": "clarification.ask", "label": "Ask a clarification", "route_ids": ["tenders.detail"]},
    ],
}


def page(path: str = "/dashboard", route_id: str | None = "dashboard", title: str = "Dashboard", **extra: Any) -> dict:
    return {"path": path, "route_id": route_id, "title": title, "forms": [], "actions": []} | extra


Turn = list[Any] | Callable[[str, list[Msg], list[Tool] | None], list[Any]]


class ScriptedModels:
    """Each role answers from its own queue of turns. A turn is a list of Text/Reasoning/Calls items (or a function of
    the prompt that returns one). Every turn is charged 1,000 input and 200 output tokens."""

    def __init__(self, **script: list[Turn]) -> None:
        self.script = {role: list(turns) for role, turns in script.items()}
        self.seen: list[tuple[str, str, list[Msg], list[str]]] = []

    def model_for(self, role: str) -> str:
        return MODEL_OF.get(role, "gpt-6-luna")

    def supports_tools(self, role: str) -> bool:
        return True

    async def stream(
        self,
        role: str,
        *,
        system: str,
        messages: list[Msg],
        tools: list[Tool] | None = None,
        max_tokens: int = 1500,
        reasoning_summary: bool = False,
    ) -> AsyncIterator[Any]:
        self.seen.append((role, system, list(messages), [t.name for t in tools or []]))
        queue = self.script.get(role) or []
        if not queue:
            raise AssertionError(f"no scripted turn left for {role}")
        turn = queue.pop(0)
        items = turn(system, messages, tools) if callable(turn) else turn
        for item in items:
            yield item
        yield Usage(self.model_for(role), 1000, 200)

    def calls(self, role: str) -> int:
        return sum(1 for r, *_ in self.seen if r == role)


def call(name: str, **arguments: Any) -> Calls:
    return Calls([Call(f"c-{name}", name, arguments)])


def think(text: str) -> Reasoning:
    return Reasoning(text)


def say(text: str) -> Text:
    return Text(text)


class FakeData:
    tools = [
        Tool("list_states", "States and codes", {"type": "object", "properties": {}}),
        Tool("search_tenders", "Search tenders", {"type": "object", "properties": {"query": {"type": "string"}}}),
    ]

    def __init__(self, log: list[tuple[str, dict[str, Any]]]) -> None:
        self.log = log

    async def call(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]:
        self.log.append((name, arguments))
        if name == "list_states":
            return json.dumps([{"code": "MH", "name": "Maharashtra"}]), True
        return json.dumps({"items": [], "total": 0}), True


def data_factory(log: list[tuple[str, dict[str, Any]]]) -> Callable[[], Any]:
    @asynccontextmanager
    async def open_data() -> AsyncGenerator[FakeData]:
        yield FakeData(log)

    return open_data


class FakeAnswer:
    def __init__(self, text: str = "EMD is earnest money: a deposit that shows a bid is serious.") -> None:
        self.text = text

    async def stream(self, message: str) -> AsyncIterator[tuple[str, Any]]:
        for word in self.text.split(" "):
            yield "token", word + " "
        yield "citations", [{"type": "knowledge", "id": "emd", "title": "EMD rules"}]
        yield "usage", {"model": "gpt-6-luna", "input_tokens": 500, "output_tokens": 50}


def solve(challenge: dict[str, Any]) -> str:
    """What the browser's altcha-lib does: find the number and send the base64 payload."""
    from altcha.v1 import solve_challenge

    solution = solve_challenge(
        challenge["challenge"], challenge["salt"], challenge["algorithm"], challenge["maxnumber"]
    )
    assert solution is not None
    payload = {k: challenge[k] for k in ("algorithm", "challenge", "salt", "signature")} | {"number": solution.number}
    return base64.b64encode(json.dumps(payload).encode()).decode()
