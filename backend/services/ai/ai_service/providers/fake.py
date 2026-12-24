"""Deterministic provider for tests: no network, predictable tool calls, text and JSON."""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import AsyncIterator
from typing import Any

from .base import Finished, Message, StreamEvent, TextDelta, ToolCall, ToolCallsReady, ToolSpec

FAKE_JSON: dict[str, Any] = {
    "summary_md": "**Road works** in the district. Bid by the deadline with EMD.",
    "key_facts": [{"label": "Estimated value", "value": "₹1.2 crore"}],
    "eligibility_matrix": [{"criterion": "Turnover", "requirement": "₹5 crore average", "source": "eligibility"}],
    "risks": ["Short bid window"],
    "checklist": ["EMD", "Experience certificates"],
    "score": 80,
    "verdict": "bid",
    "reasons": ["Domain matches your profile"],
    "gaps": [],
}


class FakeChat:
    name = "fake"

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
        last_user = next((m for m in reversed(messages) if m.role == "user"), Message("user", ""))
        index = messages.index(last_user) if last_user in messages else 0
        used_tools = any(m.role == "tool" for m in messages[index:])
        names = {t.name for t in tools or []}
        if "search_tenders" in names and not used_tools and "find" in last_user.content.lower():
            yield TextDelta("Let me search. ")
            yield ToolCallsReady([ToolCall("call_1", "search_tenders", {"query": "road", "limit": 3})])
            yield Finished(20, 5, "tool_use")
            return
        if "render_chart" in names and not used_tools and "chart" in last_user.content.lower():
            spec = {
                "kind": "chart",
                "type": "bar",
                "title": "Tenders by state",
                "x": {"key": "state", "label": "State"},
                "series": [{"key": "count", "label": "Tenders", "unit": "count"}],
                "rows": [{"state": "Maharashtra", "count": 120}, {"state": "Karnataka", "count": 80}],
            }
            yield ToolCallsReady([ToolCall("call_chart", "render_chart", spec)])
            yield Finished(20, 5, "tool_use")
            return
        if "running summary" in system:
            text = f"Earlier the user and the assistant exchanged {last_user.content.count('User:')} messages."
        elif "long-term memory" in system:
            # Saves the user's first-person sentences; "forget memory N" removes saved memory N.
            said = re.search(r"<user_message>\n(.*?)\n</user_message>", last_user.content, re.S)
            text_in = said.group(1) if said else ""
            facts = [s for s in re.split(r"(?<=[.!?])\s+", text_in) if re.match(r"(?i)(we|our|i|my)\b", s)]
            forget = [int(n) for n in re.findall(r"forget memory (\d+)", text_in)]
            text = json.dumps({"add": facts, "remove": forget})
        elif "Return only JSON" in system:
            text = json.dumps(FAKE_JSON)
        else:
            text = f"Answer about: {last_user.content[:60]}. Context docs: {system.count('<doc ')}."
            if used_tools:
                text += " I used the tender search tool."
        for word in text.split(" "):
            yield TextDelta(word + " ")
        yield Finished(max(len(system) // 4, 1), len(text) // 4, "end_turn")


class FakeEmbeddings:
    """Bag-of-words hashed into 256 dimensions: similar words give similar vectors."""

    name = "fake"
    model = "hash-256"

    async def embed(self, texts: list[str]) -> list[list[float]]:
        vectors = []
        for text in texts:
            vec = [0.0] * 256
            for word in re.findall(r"[a-z0-9]+", text.lower()):
                vec[int(hashlib.md5(word.encode(), usedforsecurity=False).hexdigest(), 16) % 256] += 1.0
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            vectors.append([v / norm for v in vec])
        return vectors


class FakeTranscriber:
    """Hears the same question every time; an empty recording is silence."""

    name = "fake"
    model = "fake"
    TEXT = "What is the EMD for road tenders in Maharashtra?"

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str:
        return self.TEXT if audio.strip(b"\0") else ""
