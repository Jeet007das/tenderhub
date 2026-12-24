import uuid

import anyio
import respx
from ai_service.main import app
from ai_service.models import ChatMessage
from ai_service.providers.base import ProviderError
from ai_service.providers.fake import FakeEmbeddings
from httpx import Response
from sqlalchemy import select
from tenderhub_common.features import FeatureState
from tenderhub_common.testing import auth_headers, make_principal

from .conftest import TENDER_ID, parse_sse

TENDER = "http://127.0.0.1:9002"
IDENTITY = "http://127.0.0.1:9001"
DOCUMENT = "http://127.0.0.1:9003"
VENDOR_ORG = uuid.uuid4()
USER = make_principal(permissions=("ai.chat", "ai.insights", "tender.view"), org_id=VENDOR_ORG, org_type="vendor")
ADMIN = make_principal(
    roles=("admin",), permissions=("ai.chat", "ai.settings", "ai.kb_manage", "tender.view"), org_type="platform"
)
OUTSIDER = make_principal(permissions=("tender.view",))
TENDER_DATA = {
    "id": TENDER_ID,
    "reference_no": "MH/PWD/1",
    "title": "Road resurfacing in Thane district",
    "summary": "Resurfacing of 12 km of district roads with bituminous concrete.",
    "description": "Road works, asphalt, drainage.",
    "status": "published",
    "state_code": "MH",
    "state_name": "Maharashtra",
    "district": "Thane",
    "domain_key": "civil",
    "domain_name": "Civil works",
    "tender_type": "open",
    "procurement_category": "works",
    "buyer_org_name": "PWD Maharashtra",
    "estimated_value": 25000000,
    "emd_amount": 500000,
    "emd_exempt_allowed": True,
    "bid_submission_end": "2099-01-01T10:00:00+00:00",
    "version": 3,
    "eligibility": [{"description": "Class A contractor"}],
}


async def index_sample_tender():
    await app.state.indexer.index_tender_data([TENDER_DATA, TENDER_DATA | {"id": str(uuid.uuid4()), "status": "draft"}])


async def test_models_and_permissions(client):
    r = await client.get("/ai/models", headers=auth_headers(USER))
    assert r.status_code == 200
    assert r.json() == [
        {
            "key": "fake",
            "label": "Test model",
            "provider": "fake",
            "supports_tools": True,
            "is_default": True,
            "status": "ok",
        }
    ]
    assert (await client.get("/ai/models", headers=auth_headers(OUTSIDER))).status_code == 403
    assert (await client.get("/ai/models")).status_code == 401


async def test_chat_streams_and_persists(client):
    headers = auth_headers(USER)
    await index_sample_tender()
    r = await client.post("/ai/chat/sessions", json={}, headers=headers)
    assert r.status_code == 201
    sid = r.json()["id"]
    r = await client.post(
        f"/ai/chat/sessions/{sid}/messages",
        json={"content": "Road resurfacing in Thane district roads, bituminous concrete?"},
        headers=headers,
    )
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(r.text)
    names = [e for e, _ in events]
    assert names[0] == "start" and names[-1] == "done" and "citations" in names and "token" in names
    text = "".join(d["text"] for e, d in events if e == "token")
    assert "Answer about: Road resurfacing in Thane" in text
    citations = next(d for e, d in events if e == "citations")["items"]
    tender_cite = next(c for c in citations if c["type"] == "tender")
    assert tender_cite["id"] == TENDER_ID and tender_cite["url"] == f"/tenders/{TENDER_ID}"
    assert set(tender_cite) == {"type", "id", "title", "url", "snippet"}
    done = events[-1][1]
    assert done["message_id"] == events[0][1]["message_id"] and done["usage"]["output_tokens"] > 0

    messages = (await client.get(f"/ai/chat/sessions/{sid}/messages", headers=headers)).json()
    assert [m["role"] for m in messages] == ["user", "assistant"]
    assert messages[1]["id"] == done["message_id"] and messages[1]["citations"]
    sessions = (await client.get("/ai/chat/sessions", headers=headers)).json()
    assert sessions[0]["title"].startswith("Road resurfacing") and sessions[0]["message_count"] == 2
    r = await client.post(f"/ai/chat/messages/{done['message_id']}/feedback", json={"rating": -1}, headers=headers)
    assert r.status_code == 200 and r.json()["feedback"] == -1
    # Another user cannot read or delete this session.
    other = auth_headers(make_principal(permissions=("ai.chat",)))
    assert (await client.get(f"/ai/chat/sessions/{sid}/messages", headers=other)).status_code == 404
    assert (await client.delete(f"/ai/chat/sessions/{sid}", headers=headers)).status_code == 204


async def test_chat_answers_without_context_when_retrieval_stalls(client):
    class Stalled(FakeEmbeddings):  # same name and model, so the same collections
        async def embed(self, texts):
            await anyio.sleep(30)
            return await super().embed(texts)

    app.state.settings.retrieval_timeout_seconds = 0.2
    app.state.vectors.set_embedder(Stalled())
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={}, headers=headers)).json()["id"]
    with anyio.fail_after(10):
        r = await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "What is EMD?"}, headers=headers)
    events = parse_sse(r.text)
    assert events[-1][0] == "done"
    assert "Answer about: What is EMD?" in "".join(d["text"] for e, d in events if e == "token")


async def test_chat_uses_tools_with_user_bearer(client, tool_calls):
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={"title": "Tools"}, headers=headers)).json()["id"]
    r = await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "Find road tenders"}, headers=headers)
    events = parse_sse(r.text)
    tools = [d for e, d in events if e == "tool"]
    assert [t["status"] for t in tools] == ["started", "finished"] and tools[0]["name"] == "search_tenders"
    assert tool_calls == [("search_tenders", {"query": "road", "limit": 3}, headers["Authorization"][7:])]
    text = "".join(d["text"] for e, d in events if e == "token")
    assert text.startswith("Let me search.") and "I used the tender search tool." in text
    citations = next(d for e, d in events if e == "citations")["items"]
    assert citations[0] == {
        "type": "tender",
        "id": TENDER_ID,
        "title": "MH/PWD/1 — Road works",
        "url": f"/tenders/{TENDER_ID}",
        "snippet": "",
    }
    stored = (await client.get(f"/ai/chat/sessions/{sid}/messages", headers=headers)).json()[1]
    assert stored["tool_calls"][0]["name"] == "search_tenders" and stored["tool_calls"][0]["status"] == "finished"


async def test_chat_guard_and_feature_flag(client):
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={}, headers=headers)).json()["id"]
    r = await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "   "}, headers=headers)
    events = parse_sse(r.text)
    assert "Please type a question." in "".join(d["text"] for e, d in events if e == "token")
    await app.state.features.publish({"ai_chat": FeatureState(enabled=False)})
    r = await client.get("/ai/chat/sessions", headers=headers)
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_disabled"


async def test_summary_is_cached_per_version(client):
    headers = auth_headers(USER)
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(f"{TENDER}/tenders/{TENDER_ID}").mock(return_value=Response(200, json=TENDER_DATA))
        r = await client.post(f"/ai/insights/tenders/{TENDER_ID}/summary", headers=headers)
        assert r.status_code == 200
        body = r.json()
        assert body["cached"] is False and body["model_key"] == "fake" and body["summary_md"]
        assert route.calls.last.request.headers["Authorization"] == headers["Authorization"]
        assert "X-Internal-Token" not in route.calls.last.request.headers
        again = (await client.post(f"/ai/insights/tenders/{TENDER_ID}/summary", headers=headers)).json()
        assert again["cached"] is True
        route.mock(return_value=Response(200, json=TENDER_DATA | {"version": 4}))
        newer = (await client.post(f"/ai/insights/tenders/{TENDER_ID}/summary", headers=headers)).json()
        assert newer["cached"] is False


async def test_fit_blends_rules_and_model(client):
    with respx.mock(assert_all_called=False) as mock:
        mock.get(f"{TENDER}/tenders/{TENDER_ID}").mock(return_value=Response(200, json=TENDER_DATA))
        org = mock.get(f"{IDENTITY}/internal/organizations/{VENDOR_ORG}").mock(
            return_value=Response(
                200,
                json={"id": str(VENDOR_ORG), "domains": ["civil"], "state_code": "MH", "turnover_cr": 50, "msme": True},
            )
        )
        r = await client.post(f"/ai/insights/tenders/{TENDER_ID}/fit", headers=auth_headers(USER))
        assert r.status_code == 200, r.text
        body = r.json()
        assert 0 <= body["score"] <= 100 and body["verdict"] in {"bid", "consider", "no_bid"}
        assert body["model_key"] == "fake" and body["reasons"]
        assert "X-Internal-Token" in org.calls.last.request.headers
    buyer = make_principal(permissions=("ai.insights",), org_type="buyer")
    r = await client.post(f"/ai/insights/tenders/{TENDER_ID}/fit", headers=auth_headers(buyer))
    assert r.status_code == 409 and r.json()["error"]["code"] == "vendor_only"


async def test_smart_search_returns_published_cards(client):
    await index_sample_tender()
    r = await client.get("/ai/search", params={"q": "road resurfacing Thane"}, headers=auth_headers(USER))
    assert r.status_code == 200
    items = r.json()["items"]
    assert len(items) == 1 and items[0]["id"] == TENDER_ID and items[0]["status"] == "published"
    assert items[0]["score"] > 0 and items[0]["estimated_value"] == 25000000 and items[0]["days_left"] > 0
    await app.state.features.publish({"smart_search": FeatureState(enabled=False)})
    assert (await client.get("/ai/search", params={"q": "road"}, headers=auth_headers(USER))).status_code == 403


async def test_document_ingestion_respects_access(client):
    doc_id = str(uuid.uuid4())
    payload = {
        "document_id": doc_id,
        "kind": "tender_doc",
        "filename": "boq.txt",
        "content_type": "text/plain",
        "size": 40,
        "owner_org_id": str(uuid.uuid4()),
        "visibility": "private",
        "linked_entity_type": "tender",
        "linked_entity_id": TENDER_ID,
    }
    with respx.mock(assert_all_called=False) as mock:
        mock.get(f"{DOCUMENT}/internal/documents/{doc_id}/content").mock(
            return_value=Response(200, content=b"Bill of quantities: bituminous macadam 4500 cubic metres.")
        )
        await app.state.indexer.ingest_document(payload)
    vectors = app.state.vectors
    assert await vectors.count("documents", {"document_id": doc_id}) == 1
    r = await client.get("/ai/kb/documents", headers=auth_headers(ADMIN))
    assert r.json()[0]["status"] == "indexed" and r.json()[0]["chunks"] == 1
    # The agent's retrieval filter hides a private document from other organisations ...
    org = str(USER.org_id)
    visible = {"$or": [{"visibility": "public"}, {"owner_org_id": org}]}
    assert await vectors.query("documents", "bituminous macadam", 5, visible) == []
    # ... and shows it to its owner.
    owner = {"$or": [{"visibility": "public"}, {"owner_org_id": payload["owner_org_id"]}]}
    hits = await vectors.query("documents", "bituminous macadam", 5, owner)
    assert hits and hits[0].metadata["document_id"] == doc_id
    await app.state.indexer.remove_document({"document_id": doc_id, "kind": "tender_doc"})
    assert await vectors.count("documents", {"document_id": doc_id}) == 0


async def test_kb_stats_and_reindex(client):
    headers = auth_headers(ADMIN)
    stats = (await client.get("/ai/kb/stats", headers=headers)).json()
    assert stats["knowledge_chunks"] > 0 and stats["embedding_provider"] == "fake"
    with respx.mock(assert_all_called=False) as mock:
        mock.get(f"{TENDER}/internal/tenders").mock(
            return_value=Response(200, json={"items": [TENDER_DATA], "total": 1, "page": 1, "page_size": 100})
        )
        r = await client.post("/ai/kb/reindex-tenders", headers=headers)
        assert r.status_code == 200 and r.json()["queued"] == 1
        for task in list(app.state.background):
            await task
    assert (await client.get("/ai/kb/stats", headers=headers)).json()["tenders_indexed"] == 1
    assert (await client.get("/ai/kb/stats", headers=auth_headers(USER))).status_code == 403


async def test_admin_settings_and_usage(client, db):
    headers = auth_headers(ADMIN)
    r = await client.get("/ai/admin/settings", headers=headers)
    assert r.status_code == 200 and r.json()["enabled_model_keys"] == ["fake"]
    body = {
        "default_model_key": "fake",
        "enabled_model_keys": ["fake"],
        "temperature": 0.5,
        "max_tokens": 800,
        "top_k": 3,
        "allow_general_questions": False,
        "system_prompt_extra": "Be brief.",
    }
    r = await client.put("/ai/admin/settings", json=body, headers=headers)
    assert r.status_code == 200 and r.json()["temperature"] == 0.5 and r.json()["allow_general_questions"] is False
    bad = await client.put(
        "/ai/admin/settings", json=body | {"enabled_model_keys": ["claude-sonnet-4-5"]}, headers=headers
    )
    assert bad.status_code == 422
    assert (await client.get("/ai/admin/settings", headers=auth_headers(USER))).status_code == 403

    sid = (await client.post("/ai/chat/sessions", json={}, headers=headers)).json()["id"]
    await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "What is EMD?"}, headers=headers)
    usage = (await client.get("/ai/admin/usage", params={"days": 7}, headers=headers)).json()
    assert usage["by_model"] == [{"model_key": "fake", "messages": 1}]
    assert usage["top_users"][0]["email"] == ADMIN.email and usage["by_day"][0]["messages"] == 1
    async with db.sessionmaker() as session:
        answer = await session.scalar(select(ChatMessage).where(ChatMessage.role == "assistant"))
        assert answer is not None and answer.latency_ms >= 0 and answer.status == "ok"


VOICE = "/ai/chat/transcribe"


def recording(data: bytes = b"\x1aE\xdf\xa3 opus frames", media_type: str = "audio/webm;codecs=opus") -> dict:
    return {"audio": ("blob", data, media_type)}


async def test_voice_question_becomes_text(client):
    headers = auth_headers(USER)
    r = await client.post(VOICE, files=recording(), headers=headers)
    assert r.status_code == 200 and r.json() == {"text": "What is the EMD for road tenders in Maharashtra?"}
    r = await client.post(VOICE, files=recording(b"mp4 audio", "audio/mp4"), headers=headers)
    assert r.status_code == 200  # Safari records MP4


async def test_voice_rejects_bad_uploads(client):
    headers = auth_headers(USER)
    r = await client.post(VOICE, files=recording(media_type="application/pdf"), headers=headers)
    assert r.status_code == 415 and r.json()["error"]["code"] == "unsupported_audio"
    r = await client.post(VOICE, files=recording(b""), headers=headers)
    assert r.json()["error"]["code"] == "empty_audio"
    r = await client.post(VOICE, files={"file": ("blob", b"audio", "audio/webm")}, headers=headers)
    assert r.json()["error"]["code"] == "invalid_audio"
    r = await client.post(VOICE, files=recording(b"\0\0\0"), headers=headers)  # the fake hears silence
    assert r.status_code == 422 and r.json()["error"]["code"] == "no_speech"
    app.state.settings.transcribe_max_bytes = 1024
    r = await client.post(VOICE, files=recording(b"x" * 2048), headers=headers)
    assert r.status_code == 413 and r.json()["error"]["code"] == "audio_too_large"


async def test_voice_needs_chat_access_and_a_working_provider(client):
    assert (await client.post(VOICE, files=recording())).status_code == 401
    assert (await client.post(VOICE, files=recording(), headers=auth_headers(OUTSIDER))).status_code == 403

    class Broken:
        name, model = "openai", "gpt-transcribe"

        async def transcribe(self, audio, filename, content_type):
            raise ProviderError("OpenAI could not transcribe the audio (insufficient_quota).", "auth", "x")

    app.state.hub.set_transcriber(Broken())
    r = await client.post(VOICE, files=recording(), headers=auth_headers(USER))
    assert r.status_code == 503 and r.json()["error"]["code"] == "voice_unavailable"
    await app.state.features.publish({"ai_chat": FeatureState(enabled=False)})
    r = await client.post(VOICE, files=recording(), headers=auth_headers(USER))
    assert r.json()["error"]["code"] == "feature_disabled"


async def test_chat_shows_a_chart_and_keeps_it_with_the_message(client):
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={"title": "Chart"}, headers=headers)).json()["id"]
    r = await client.post(
        f"/ai/chat/sessions/{sid}/messages", json={"content": "Show a chart of tenders by state"}, headers=headers
    )
    events = parse_sse(r.text)
    names = [e for e, _ in events]
    assert names.index("ui") < names.index("done")
    part = next(d for e, d in events if e == "ui")["item"]
    assert part["uri"].startswith("ui://tenderhub/chart/chart-")
    assert part["mimeType"] == "application/vnd.tenderhub.ui+json"
    assert part["spec"]["type"] == "bar" and part["spec"]["rows"][0] == {"state": "Maharashtra", "count": 120.0}
    tool = [d for e, d in events if e == "tool"][-1]
    assert (
        tool["name"] == "render_chart" and tool["status"] == "finished" and tool["summary"] == "bar: Tenders by state"
    )
    stored = (await client.get(f"/ai/chat/sessions/{sid}/messages", headers=headers)).json()[1]
    assert stored["ui"] == [part] and stored["content"]  # the text answer is kept too, for history and copy


async def test_a_chart_the_data_tool_attached_shows_when_the_model_draws_none(client, monkeypatch):
    from tenderhub_common.ui_resources import normalize_spec, resource

    from .conftest import FakeToolbox

    preset = resource(
        normalize_spec(
            {
                "type": "hbar",
                "title": "Tenders by state",
                "x": {"key": "name"},
                "series": [{"key": "count", "label": "Tenders"}],
                "rows": [{"name": "Maharashtra", "count": 143}],
            }
        ),
        slug="search_tenders",
    )
    taken: list[int] = []

    def take_ui(self):
        taken.append(1)
        return [preset] if len(taken) == 1 else []

    monkeypatch.setattr(FakeToolbox, "take_ui", take_ui, raising=False)
    headers = auth_headers(USER)
    sid = (await client.post("/ai/chat/sessions", json={"title": "Preset"}, headers=headers)).json()["id"]
    r = await client.post(
        f"/ai/chat/sessions/{sid}/messages", json={"content": "Find road tenders as a chart"}, headers=headers
    )
    events = parse_sse(r.text)
    assert [d["item"]["uri"] for e, d in events if e == "ui"] == ["ui://tenderhub/chart/search_tenders"]
    # Without a word asking for a picture, the attached chart stays hidden.
    taken.clear()
    r = await client.post(f"/ai/chat/sessions/{sid}/messages", json={"content": "Find road tenders"}, headers=headers)
    assert not [e for e, _ in parse_sse(r.text) if e == "ui"]
