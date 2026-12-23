"""Chat memory: the rolling summary of a long chat, and what the assistant remembers about each user."""

import asyncio

import pytest
from ai_service.main import app
from ai_service.memory import clean_fact, looks_sensitive, mentions_self
from ai_service.models import ChatSession
from ai_service.providers.fake import FakeChat
from sqlalchemy import update
from tenderhub_common.features import FeatureState
from tenderhub_common.testing import auth_headers, make_principal

from .conftest import parse_sse

USER = make_principal(permissions=("ai.chat", "tender.view"))
OTHER = make_principal(permissions=("ai.chat", "tender.view"), email="other@demo.example")
OUTSIDER = make_principal(permissions=("tender.view",))


class Spy:
    """Records what each call sends to the model, then answers like the fake model."""

    name = "fake"

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.inner = FakeChat()

    async def stream(self, **kwargs):
        self.calls.append(kwargs)
        async for event in self.inner.stream(**kwargs):
            yield event

    def chats(self) -> list[dict]:
        return [c for c in self.calls if "TenderHub Assistant" in c["system"]]

    def jobs(self, marker: str) -> list[dict]:
        return [c for c in self.calls if marker in c["system"]]


@pytest.fixture
def spy(client):
    recorder = Spy()
    app.state.hub.set_chat("fake", recorder)
    return recorder


async def settle():
    """Wait for the background jobs started after an answer (summary and memory)."""
    while pending := [task for task in app.state.background if not task.done()]:
        await asyncio.gather(*pending)


async def new_chat(client, principal=USER) -> str:
    r = await client.post("/ai/chat/sessions", json={}, headers=auth_headers(principal))
    return r.json()["id"]


async def ask(client, session_id: str, text: str, principal=USER) -> str:
    r = await client.post(
        f"/ai/chat/sessions/{session_id}/messages", json={"content": text}, headers=auth_headers(principal)
    )
    assert r.status_code == 200
    events = parse_sse(r.text)
    assert events[-1][0] == "done", events[-1]
    await settle()
    return "".join(d["text"] for e, d in events if e == "token")


async def memories(client, principal=USER) -> dict:
    r = await client.get("/ai/memory", headers=auth_headers(principal))
    assert r.status_code == 200
    return r.json()


def test_helpers():
    assert mentions_self("We bid on road works") and mentions_self("remember this") and mentions_self("हम MSE हैं")
    assert not mentions_self("Which tenders close this week in Pune?")
    for secret in (
        "My password is hunter2",
        "PAN ABCDE1234F",
        "GSTIN 27ABCDE1234F1Z5",
        "Aadhaar 1234 5678 9012",
        "Call 98765 43210",
        "Account 123456789012",
        "Mail me at a.b@example.com",
        "key sk-abcdefghijklmnop",
    ):
        assert looks_sensitive(secret), secret
    assert not looks_sensitive("Turnover of ₹5 crore, MSE registered, bids in Maharashtra and Goa")
    assert clean_fact("  - Bids on   road works. ") == "Bids on road works."
    assert clean_fact("2 offices in Pune") == "2 offices in Pune"


async def test_long_chat_is_summarised_and_keeps_recent_messages(client, spy):
    sid = await new_chat(client)
    for n in range(1, 10):
        await ask(client, sid, f"Question {n} about tenders?")
    async with app.state.db.sessionmaker() as db:
        chat = await db.get(ChatSession, sid)
        assert chat.summary is None and chat.summarized_count == 0  # 18 messages: under the window plus a batch

    await ask(client, sid, "Question 10 about tenders?")  # 20 messages: the oldest 8 are folded
    async with app.state.db.sessionmaker() as db:
        chat = await db.get(ChatSession, sid)
        assert chat.summarized_count == 8 and chat.summary.startswith("Earlier the user")
    summary_job = spy.jobs("running summary")[-1]
    assert "Question 1 about" in summary_job["messages"][0].content
    assert "Question 5 about" not in summary_job["messages"][0].content  # only the folded messages

    await ask(client, sid, "Question 11 about tenders?")
    last = spy.chats()[-1]
    assert "<chat_summary>" in last["system"] and chat.summary in last["system"]
    sent = [m.content for m in last["messages"]]
    assert len(sent) == 13 and sent[0] == "Question 5 about tenders?" and sent[-1] == "Question 11 about tenders?"


async def test_a_stale_summary_job_does_not_overwrite_a_newer_one(client, spy):
    sid = await new_chat(client)
    for n in range(1, 10):
        await ask(client, sid, f"Question {n}?")
    async with app.state.db.sessionmaker() as db:
        await db.execute(update(ChatSession).where(ChatSession.id == sid).values(summarized_count=0))
        await db.commit()
    service = app.state.memory
    model = app.state.models["fake"]
    real = service._complete

    async def racing(*args):
        async with app.state.db.sessionmaker() as db:  # another job finishes first
            await db.execute(update(ChatSession).where(ChatSession.id == sid).values(summarized_count=2))
            await db.commit()
        return await real(*args)

    await ask(client, sid, "Question 10?")
    async with app.state.db.sessionmaker() as db:
        await db.execute(update(ChatSession).where(ChatSession.id == sid).values(summarized_count=0, summary=None))
        await db.commit()
    service._complete = racing
    try:
        assert await service.summarize(sid, model) is False
    finally:
        service._complete = real
    async with app.state.db.sessionmaker() as db:
        chat = await db.get(ChatSession, sid)
        assert chat.summarized_count == 2 and chat.summary is None


async def test_learns_about_the_user_and_uses_it_in_every_chat(client, spy):
    sid = await new_chat(client)
    await ask(client, sid, "Which tenders close this week?")
    assert spy.jobs("long-term memory") == []  # nothing about the user: no memory call at all

    await ask(client, sid, "We bid on road works in Maharashtra. Which tenders suit us?")
    state = await memories(client)
    assert state["enabled"] and state["available"]
    assert [(m["content"], m["source"], m["session_id"]) for m in state["items"]] == [
        ("We bid on road works in Maharashtra.", "chat", sid)
    ]

    other_chat = await new_chat(client)
    await ask(client, other_chat, "Any new tenders?")
    system = spy.chats()[-1]["system"]
    assert "<user_memory>\n- We bid on road works in Maharashtra.\n</user_memory>" in system

    # Someone else never sees it.
    theirs = await new_chat(client, OTHER)
    await ask(client, theirs, "Any new tenders?", OTHER)
    assert "<user_memory>" not in spy.chats()[-1]["system"]
    assert (await memories(client, OTHER))["items"] == []

    # Saying it again saves nothing new; secrets are never saved; "forget" removes it.
    await ask(client, sid, "We bid on road works in Maharashtra. My PAN is ABCDE1234F.")
    assert [m["content"] for m in (await memories(client))["items"]] == ["We bid on road works in Maharashtra."]
    await ask(client, sid, "Please forget memory 1.")
    assert (await memories(client))["items"] == []


async def test_memory_switched_off_saves_and_uses_nothing(client, spy):
    headers = auth_headers(USER)
    await client.post("/ai/memory", json={"content": "Prefers answers in Hindi."}, headers=headers)
    r = await client.put("/ai/memory/settings", json={"enabled": False}, headers=headers)
    assert r.json() == {"enabled": False}
    sid = await new_chat(client)
    await ask(client, sid, "We are an MSE in Pune.")
    state = await memories(client)
    assert state["enabled"] is False and [m["content"] for m in state["items"]] == ["Prefers answers in Hindi."]
    assert "<user_memory>" not in spy.chats()[-1]["system"] and spy.jobs("long-term memory") == []

    await client.put("/ai/memory/settings", json={"enabled": True}, headers=headers)
    await ask(client, sid, "Any tenders for us?")
    assert "- Prefers answers in Hindi." in spy.chats()[-1]["system"]

    app.state.settings.memory_enabled = False  # switched off for everyone
    await ask(client, sid, "Any tenders for us?")
    assert "<user_memory>" not in spy.chats()[-1]["system"]
    assert (await memories(client))["available"] is False


async def test_memory_api(client):
    headers = auth_headers(USER)
    r = await client.post("/ai/memory", json={"content": "  Turnover of ₹5 crore last year. "}, headers=headers)
    assert r.status_code == 201
    item = r.json()
    assert item["content"] == "Turnover of ₹5 crore last year." and item["source"] == "manual"

    r = await client.post("/ai/memory", json={"content": "turnover of ₹5 crore last year."}, headers=headers)
    assert r.status_code == 409 and r.json()["error"]["code"] == "duplicate_memory"
    r = await client.post("/ai/memory", json={"content": "Our GeM password is abc123"}, headers=headers)
    assert r.status_code == 422 and r.json()["error"]["code"] == "sensitive_memory"

    r = await client.patch(f"/ai/memory/{item['id']}", json={"content": "Turnover of ₹6 crore."}, headers=headers)
    assert r.status_code == 200 and r.json()["content"] == "Turnover of ₹6 crore."
    other = auth_headers(OTHER)
    assert (await client.patch(f"/ai/memory/{item['id']}", json={"content": "x y z"}, headers=other)).status_code == 404
    assert (await client.delete(f"/ai/memory/{item['id']}", headers=other)).status_code == 404

    app.state.settings.memory_max_items = 2
    await client.post("/ai/memory", json={"content": "Bids in Goa."}, headers=headers)
    r = await client.post("/ai/memory", json={"content": "Bids in Kerala."}, headers=headers)
    assert r.status_code == 409 and r.json()["error"]["code"] == "memory_full"

    assert (await client.delete(f"/ai/memory/{item['id']}", headers=headers)).status_code == 204
    assert [m["content"] for m in (await memories(client))["items"]] == ["Bids in Goa."]
    assert (await client.delete("/ai/memory", headers=headers)).status_code == 204
    assert (await memories(client))["items"] == []

    assert (await client.get("/ai/memory")).status_code == 401
    assert (await client.get("/ai/memory", headers=auth_headers(OUTSIDER))).status_code == 403
    await app.state.features.publish({"ai_chat": FeatureState(enabled=False)})
    r = await client.get("/ai/memory", headers=headers)
    assert r.json()["error"]["code"] == "feature_disabled"


async def test_full_memory_drops_the_oldest_learned_items_first(client):
    headers = auth_headers(USER)
    await client.post("/ai/memory", json={"content": "Prefers short answers."}, headers=headers)
    app.state.settings.memory_max_items = 3
    service = app.state.memory
    model = app.state.models["fake"]
    added, _ = await service.learn(USER.user_id, None, "We bid in Pune. We are an MSE. We use GeM.", "", model)
    assert added == 3
    items = (await memories(client))["items"]
    assert len(items) == 3 and "Prefers short answers." in [m["content"] for m in items]  # yours are kept
