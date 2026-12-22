import io
import json
import uuid

import docx
import httpx
import openpyxl
import respx
from ai_service.agent import tender_citations_from_tool
from ai_service.config import Settings
from ai_service.consumers import build_handlers
from ai_service.extraction import ExtractionError, chunk_text, extract_text
from ai_service.main import app
from ai_service.providers import build_models
from ai_service.providers.base import Finished, Message, TextDelta, ToolCall, ToolCallsReady, ToolSpec
from ai_service.providers.bedrock import to_bedrock_messages
from ai_service.providers.ollama import OllamaChat
from httpx import Response
from tenderhub_common.events import Event

from .conftest import TENDER_ID
from .test_ai import TENDER_DATA

TENDER = "http://127.0.0.1:9002"


async def test_ollama_stream_text_tools_and_no_thinking():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.update(json.loads(request.content))
        lines = [
            {"message": {"role": "assistant", "content": "Checking"}, "done": False},
            {
                "message": {
                    "role": "assistant",
                    "content": "",
                    "tool_calls": [{"function": {"name": "search_tenders", "arguments": {"query": "roads"}}}],
                },
                "done": False,
            },
            {"message": {"role": "assistant", "content": ""}, "done": True, "prompt_eval_count": 50, "eval_count": 7},
        ]
        return httpx.Response(200, content="\n".join(json.dumps(x) for x in lines).encode())

    chat = OllamaChat("http://ollama.test", transport=httpx.MockTransport(handler))
    tool = ToolSpec("search_tenders", "Search", {"type": "object", "properties": {}})
    events = [
        e async for e in chat.stream(model_id="qwen3:14b", system="sys", messages=[Message("user", "hi")], tools=[tool])
    ]
    await chat.aclose()
    assert seen["think"] is False and seen["tools"][0]["function"]["name"] == "search_tenders"
    assert seen["messages"][0] == {"role": "system", "content": "sys"}
    assert events[0] == TextDelta("Checking")
    assert isinstance(events[1], ToolCallsReady) and events[1].calls[0].arguments == {"query": "roads"}
    assert events[2] == Finished(50, 7, "tool_use")


def test_bedrock_messages_alternate_and_carry_tool_results():
    call = ToolCall("t1", "search_tenders", {"query": "roads"})
    out = to_bedrock_messages(
        [
            Message("assistant", "stale"),
            Message("user", "a"),
            Message("user", "b"),
            Message("assistant", "", tool_calls=[call]),
            Message("tool", "result", tool_call_id="t1", name="x"),
        ],
        "be brief",
        supports_system=False,
    )
    assert [m["role"] for m in out] == ["user", "assistant", "user"]
    assert out[0]["content"][0]["text"].startswith("Instructions:") and len(out[0]["content"]) == 3
    assert out[1]["content"][0]["toolUse"]["name"] == "search_tenders"
    assert out[2]["content"][0]["toolResult"]["toolUseId"] == "t1"


def test_model_registry_hides_unconfigured_providers():
    keys = list(build_models(Settings(_env_file=None, llm_provider="ollama", bedrock_enabled=False)))
    assert keys == ["qwen3-14b"]
    both = build_models(
        Settings(
            _env_file=None,
            llm_provider="bedrock",
            ollama_enabled=True,
            bedrock_model_claude_sonnet_4_5="anthropic.claude",
            bedrock_model_mistral_7b="m7",
        )
    )
    assert list(both) == ["claude-sonnet-4-5", "mistral-7b", "qwen3-14b"]
    assert both["mistral-7b"].supports_tools is False


def test_extraction_formats_and_chunking():
    document = docx.Document()
    document.add_paragraph("Scope of work: drainage")
    buffer = io.BytesIO()
    document.save(buffer)
    assert "drainage" in extract_text(buffer.getvalue(), "", "scope.docx")
    book = openpyxl.Workbook()
    book.active.append(["Item", "Qty"])
    book.active.append(["Cement", 40])
    buffer = io.BytesIO()
    book.save(buffer)
    assert "Cement" in extract_text(buffer.getvalue(), "", "boq.xlsx")
    assert extract_text(b"# Title\nbody", "text/markdown", "a.md").startswith("# Title")
    try:
        extract_text(b"\x00\x01", "image/png", "x.png")
        raise AssertionError("expected ExtractionError")
    except ExtractionError:
        pass
    chunks = chunk_text(" ".join(f"w{n}" for n in range(1500)), 600, 80)
    assert len(chunks) == 3 and chunks[1].split()[0] == "w520"


def test_tool_output_becomes_tender_citations():
    text = json.dumps(
        {
            "items": [
                {
                    "id": TENDER_ID,
                    "reference_no": "R1",
                    "title": "T",
                    "url": f"/tenders/{TENDER_ID}",
                    "buyer_org_name": "PWD",
                },
                {"id": "x", "url": "https://evil.example"},
            ]
        }
    )
    assert tender_citations_from_tool(text) == [
        {"type": "tender", "id": TENDER_ID, "title": "R1 — T", "url": f"/tenders/{TENDER_ID}", "snippet": "PWD"}
    ]
    assert tender_citations_from_tool("not json") == []


async def test_consumer_handlers_follow_tender_events(client):
    handlers = build_handlers(app.state.indexer)
    vectors = app.state.vectors
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(f"{TENDER}/internal/tenders/{TENDER_ID}").mock(return_value=Response(200, json=TENDER_DATA))
        event = Event(
            id="1-0",
            type="tender.published",
            source="tender",
            actor_id=None,
            occurred_at="",
            payload={"tender_id": TENDER_ID},
        )
        await handlers["tender.*"](event)
        assert await vectors.count("tenders") == 1
        route.mock(return_value=Response(200, json=TENDER_DATA | {"status": "draft"}))
        await handlers["tender.*"](event)
        assert await vectors.count("tenders") == 0
        route.mock(return_value=Response(404, json={"error": {"code": "not_found", "message": "x"}}))
        await handlers["tender.*"](event)
    await handlers["document.deleted"](
        Event(
            id="2-0",
            type="document.deleted",
            source="document",
            actor_id=None,
            occurred_at="",
            payload={"document_id": str(uuid.uuid4()), "kind": "tender_doc"},
        )
    )
