import email
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import Response
from notification_service.mailer import Mailer, is_reserved, recipient_tag
from notification_service.models import MailLog, Notification, Preference
from sqlalchemy import func, select
from tenderhub_common.audit import record_audit
from tenderhub_common.events import Event, EventBus
from tenderhub_common.features import FeatureState
from tenderhub_common.testing import auth_headers, internal_headers, make_principal

IDENTITY = "http://127.0.0.1:9001"
TENDER = "http://127.0.0.1:9002"


def event(event_type: str, payload: dict, event_id: str | None = None) -> Event:
    return Event(
        id=event_id or f"{uuid.uuid4().int % 10**12}-0",
        type=event_type,
        source="test",
        occurred_at=datetime.now(UTC).isoformat(),
        actor_id=None,
        payload=payload,
    )


async def rows(client, model, *where):
    async with client.app.state.db.sessionmaker() as session:
        return (await session.execute(select(model).where(*where))).scalars().all()


def batch_users(upstream, users: dict[uuid.UUID, str]):
    upstream.post(f"{IDENTITY}/internal/users/batch").mock(
        side_effect=lambda request: Response(
            200,
            json=[
                {"id": str(uid), "email": addr, "full_name": "Asha Rao", "status": "active"}
                for uid, addr in users.items()
                if str(uid) in request.content.decode()
            ],
        )
    )


async def test_inbox_endpoints(client):
    me, other = make_principal(), make_principal()
    processor = client.app.state.processor
    await processor.alert(
        [me.user_id, me.user_id], type="t", title="First", body="b", link="/x", preference=None, send_email=False
    )
    await processor.alert(
        [me.user_id, other.user_id], type="t", title="Second", body="b", link=None, preference=None, send_email=False
    )
    h = auth_headers(me)
    r = await client.get("/notifications", headers=h, params={"page_size": 1})
    assert r.json()["total"] == 2 and len(r.json()["items"]) == 1
    assert (await client.get("/notifications/unread-count", headers=h)).json() == {"count": 2}
    first = r.json()["items"][0]["id"]
    assert (await client.post(f"/notifications/{first}/read", headers=auth_headers(other))).status_code == 404
    r = await client.post(f"/notifications/{first}/read", headers=h)
    assert r.status_code == 200 and r.json()["read_at"]
    assert (await client.get("/notifications", headers=h, params={"unread_only": True})).json()["total"] == 1
    assert (await client.post("/notifications/read-all", headers=h)).json() == {"updated": 1}
    assert (await client.get("/notifications/unread-count", headers=h)).json() == {"count": 0}
    assert (await client.get("/notifications/unread-count", headers=auth_headers(other))).json() == {"count": 1}
    assert (await client.get("/notifications")).status_code == 401


async def test_preferences(client):
    h = auth_headers(make_principal())
    assert (await client.get("/notifications/preferences", headers=h)).json() == {
        "email_enabled": True,
        "deadline_reminders": True,
        "saved_search_alerts": True,
        "bid_updates": True,
    }
    body = {"email_enabled": True, "deadline_reminders": False, "saved_search_alerts": True, "bid_updates": False}
    assert (await client.put("/notifications/preferences", headers=h, json=body)).json() == body
    assert (await client.get("/notifications/preferences", headers=h)).json() == body


async def test_transactional_emails_console_and_reserved(client):
    processor = client.app.state.processor
    await processor.on_user_registered(
        event(
            "user.registered",
            {
                "user_id": str(uuid.uuid4()),
                "email": "asha@tenders.co.in",
                "full_name": "Asha <b>Rao</b>",
                "verify_url": "http://localhost:5173/verify-email?token=abc",
            },
        )
    )
    await processor.on_user_invited(
        event(
            "user.invited",
            {
                "user_id": str(uuid.uuid4()),
                "email": "officer@demo.example",
                "invite_url": "http://x/i",
                "full_name": None,
                "invited_by_name": "Priya",
                "role_names": ["Evaluator"],
                "organization_name": "PWD",
            },
        )
    )
    await processor.on_password_reset(
        event(
            "user.password_reset_requested",
            {
                "user_id": str(uuid.uuid4()),
                "email": "asha@tenders.co.in",
                "full_name": "Asha",
                "reset_url": "http://x/r",
            },
        )
    )
    log = {m.template: m for m in await rows(client, MailLog)}
    verify = log["verify_email"]
    assert verify.status == "console" and "verify-email?token=abc" in verify.body_html
    assert "Asha &lt;b&gt;Rao&lt;/b&gt;" in verify.body_html and "<b>Rao</b>" not in verify.body_html
    assert log["invitation"].status == "skipped" and log["invitation"].body_html is None
    assert log["password_reset"].status == "console"


async def test_smtp_mode_uses_starttls(client):
    sent = []

    async def fake_send(message, **kwargs):
        sent.append((message, kwargs))

    settings = client.app.state.mailer.settings.model_copy(update={"email_mode": "smtp"})
    mailer = Mailer(settings, client.app.state.db.sessionmaker, sender=fake_send)
    status = await mailer.send(
        to="asha@tenders.co.in",
        template="alert",
        subject="Line one\r\nBcc: evil@x.com",
        context={"full_name": "Asha", "lines": ["Hello"], "facts": [], "cta_label": "Go", "cta_url": "http://x"},
    )
    assert status == "sent"
    message, kwargs = sent[0]
    assert kwargs["start_tls"] is True and kwargs["port"] == 587 and kwargs["hostname"] == "smtp.invalid"
    assert message["Subject"] == "Line one Bcc: evil@x.com" and message["Bcc"] is None
    parsed = email.message_from_bytes(message.as_bytes())
    assert sorted(part.get_content_type() for part in parsed.walk() if not part.is_multipart()) == [
        "text/html",
        "text/plain",
    ]
    stored = (await rows(client, MailLog))[0]
    assert stored.status == "sent" and stored.body_html is None

    async def broken(message, **kwargs):
        raise ConnectionRefusedError("smtp down")

    failing = Mailer(settings, client.app.state.db.sessionmaker, sender=broken)
    assert (
        await failing.send(
            to="a@tenders.co.in",
            template="alert",
            subject="x",
            context={"lines": ["x"], "facts": [], "cta_label": None, "cta_url": None, "full_name": None},
        )
        == "failed"
    )


async def test_saved_search_alert_respects_frequency_feature_and_preferences(client, upstream):
    u1, u2, u3 = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    tender_id = str(uuid.uuid4())
    upstream.get(f"{TENDER}/internal/saved-searches/matches").mock(
        Response(
            200,
            json=[
                {"user_id": str(u1), "saved_search_id": "s1", "name": "Roads in MH", "alert_frequency": "instant"},
                {"user_id": str(u1), "saved_search_id": "s2", "name": "Bridges", "alert_frequency": "daily"},
                {"user_id": str(u2), "saved_search_id": "s3", "name": "Daily digest", "alert_frequency": "daily"},
                {"user_id": str(u3), "saved_search_id": "s4", "name": "Muted", "alert_frequency": "instant"},
            ],
        )
    )
    batch_users(upstream, {u1: "u1@tenders.co.in", u2: "u2@tenders.co.in", u3: "u3@tenders.co.in"})
    async with client.app.state.db.sessionmaker() as session:
        session.add(
            Preference(
                user_id=u3, email_enabled=True, deadline_reminders=True, saved_search_alerts=False, bid_updates=True
            )
        )
        await session.commit()
    published = event(
        "tender.published",
        {
            "tender_id": tender_id,
            "reference_no": "MH/PWD/1",
            "title": "Road",
            "estimated_value": 25_000_000,
            "bid_submission_end": "2027-01-10",
        },
    )
    processor = client.app.state.processor
    await processor.on_tender_published(published)
    notes = await rows(client, Notification)
    assert {n.user_id for n in notes} == {u1, u2, u3}
    assert next(n for n in notes if n.user_id == u1).title == "New tender matches “Roads in MH”, “Bridges”"
    assert [m.to for m in await rows(client, MailLog)] == ["u1@tenders.co.in"]

    await client.app.state.features.publish({"email_notifications": FeatureState(enabled=False)})
    await processor.on_tender_published(published)
    assert len(await rows(client, MailLog)) == 1 and len(await rows(client, Notification)) == 6


async def test_bid_and_tender_lifecycle_notifications(client, upstream):
    buyer_org, vendor_org = uuid.uuid4(), uuid.uuid4()
    officer, evaluator, bidder, watcher = (uuid.uuid4() for _ in range(4))
    tender_id, bid_id = str(uuid.uuid4()), str(uuid.uuid4())
    upstream.get(f"{IDENTITY}/internal/organizations/{buyer_org}/members").mock(
        side_effect=lambda request: Response(
            200,
            json=[
                {
                    "id": str(evaluator if request.url.params["permission"] == "bid.evaluate" else officer),
                    "email": "o@x.in",
                }
            ],
        )
    )
    upstream.get(f"{IDENTITY}/internal/organizations/{vendor_org}/members").mock(
        Response(200, json=[{"id": str(bidder), "email": "b@x.in"}])
    )
    upstream.get(f"{TENDER}/internal/tenders/{tender_id}/watchers").mock(Response(200, json=[str(watcher)]))
    upstream.get(f"{TENDER}/internal/tenders/{tender_id}/participants").mock(
        Response(
            200,
            json={
                "buyer_org_id": str(buyer_org),
                "bidder_org_ids": [str(vendor_org)],
                "bidder_user_ids": [str(bidder)],
            },
        )
    )
    batch_users(
        upstream, {bidder: "bidder@vendor.in", officer: "officer@gov.in", evaluator: "e@gov.in", watcher: "w@gov.in"}
    )
    base = {
        "tender_id": tender_id,
        "reference_no": "KA/IT/7",
        "title": "Portal",
        "buyer_org_id": str(buyer_org),
        "bid_id": bid_id,
        "vendor_org_id": str(vendor_org),
        "vendor_org_name": "Deccan Digital",
        "submitted_by": str(bidder),
    }
    p = client.app.state.processor
    await p.on_bid_submitted(event("bid.submitted", base))
    await p.on_tender_closed(event("tender.closed", base))
    await p.on_corrigendum(event("tender.corrigendum_issued", {**base, "corrigendum_no": 2, "summary": "Date moved"}))
    await p.on_bid_evaluated(event("bid.evaluated", {**base, "qualified": True}))
    await p.on_tender_awarded(event("tender.awarded", {**base, "amount": 1}))
    await p.on_clarification_asked(event("clarification.asked", base))
    await p.on_clarification_answered(
        event("clarification.answered", {**base, "asked_by_user_id": str(bidder), "is_public": True})
    )
    by_user: dict[uuid.UUID, list[str]] = {}
    for n in await rows(client, Notification):
        by_user.setdefault(n.user_id, []).append(n.type)
    assert sorted(by_user[officer]) == ["bid_received", "clarification_asked"]
    assert by_user[evaluator] == ["tender_closed"]
    assert sorted(by_user[bidder]) == [
        "bid_evaluated",
        "bid_submitted",
        "clarification_answered",
        "corrigendum",
        "tender_awarded",
    ]
    assert sorted(by_user[watcher]) == ["clarification_published", "corrigendum"]
    received = (await rows(client, Notification, Notification.type == "bid_received"))[0]
    assert "Deccan" not in received.body  # sealed bids: no vendor name before opening
    mails = await rows(client, MailLog)
    assert "New bid received" not in {m.subject for m in mails}  # buyer gets bid receipts in-app only
    assert ("bidder@vendor.in", "Bid submitted successfully") in {(m.to, m.subject) for m in mails}


async def test_audit_consumer_admin_api_and_idempotency(client):
    bus = EventBus(client.app.state.redis, "identity")
    await bus.ensure_group("notification")
    admin = make_principal(roles=("admin",), permissions=("admin.audit.view", "admin.system.view"))
    await record_audit(
        bus,
        action="role.updated",
        entity_type="role",
        entity_id="evaluator",
        summary="Granted bid.evaluate",
        principal=admin,
        before={"perms": []},
        after={"perms": ["bid.evaluate"]},
    )
    await record_audit(
        bus,
        action="feature.toggled",
        entity_type="feature",
        entity_id="ai_chat",
        summary="Turned off AI assistant",
        principal=admin,
    )
    handled = await bus.process_batch("notification", "t", client.app.state.processor.handlers(), block_ms=10)
    assert handled == 2
    h = auth_headers(admin)
    page = (await client.get("/admin/audit", headers=h)).json()
    assert page["total"] == 2 and page["items"][0]["action"] == "feature.toggled"
    assert page["items"][1]["after"] == {"perms": ["bid.evaluate"]} and page["items"][1]["actor_email"] == admin.email
    assert (await client.get("/admin/audit", headers=h, params={"q": "granted"})).json()["total"] == 1
    assert (await client.get("/admin/audit", headers=h, params={"action": "role.updated"})).json()["total"] == 1
    future = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    assert (await client.get("/admin/audit", headers=h, params={"from": future})).json()["total"] == 0
    assert (await client.get("/admin/audit/facets", headers=h)).json() == {
        "actions": ["feature.toggled", "role.updated"],
        "entity_types": ["feature", "role"],
    }
    assert (await client.get("/admin/audit", headers=auth_headers(make_principal()))).status_code == 403

    dup = event("audit.recorded", {"action": "x", "entity_type": "y", "summary": "z"}, event_id="1-1")
    await client.app.state.processor.on_audit(dup)
    await client.app.state.processor.on_audit(dup)
    assert (await client.get("/admin/audit", headers=h)).json()["total"] == 3


async def test_deadline_reminders_once_per_window(client, upstream):
    u1, u2 = uuid.uuid4(), uuid.uuid4()
    now = datetime.now(UTC)
    upstream.get(f"{TENDER}/internal/reminders").mock(
        Response(
            200,
            json=[
                {
                    "user_id": str(u1),
                    "tender_id": "t1",
                    "reference_no": "R1",
                    "title": "Bridge",
                    "bid_submission_end": (now + timedelta(hours=30)).isoformat(),
                },
                {
                    "user_id": str(u2),
                    "tender_id": "t2",
                    "reference_no": "R2",
                    "title": "Pump",
                    "bid_submission_end": (now + timedelta(hours=10)).isoformat(),
                },
                {
                    "user_id": str(u2),
                    "tender_id": "t3",
                    "reference_no": "R3",
                    "title": "Past",
                    "bid_submission_end": (now - timedelta(hours=1)).isoformat(),
                },
            ],
        )
    )
    batch_users(upstream, {u1: "u1@tenders.co.in", u2: "u2@tenders.co.in"})
    p, redis = client.app.state.processor, client.app.state.redis
    assert await p.deadline_reminders(redis) == 2
    assert await p.deadline_reminders(redis) == 0
    notes = await rows(client, Notification)
    assert sorted(n.title for n in notes) == ["Bids close in 10 hours", "Bids close in 30 hours"]
    mails = await rows(client, MailLog)
    assert len(mails) == 2 and all(m.template == "deadline_reminder" for m in mails)
    assert await redis.exists(f"tenderhub:reminder:{u2}:t2:24h")


async def test_internal_notify_and_mail_log(client):
    user = make_principal()
    body = {"user_ids": [str(user.user_id)], "type": "system", "title": "Maintenance", "body": "Tonight"}
    assert (await client.post("/internal/notify", json=body)).status_code == 401
    r = await client.post("/internal/notify", json=body, headers=internal_headers())
    assert r.json() == {"created": 1, "emailed": 0}
    assert (await client.get("/notifications/unread-count", headers=auth_headers(user))).json() == {"count": 1}

    await client.app.state.mailer.send(
        to="a@tenders.co.in",
        template="alert",
        subject="Hi",
        context={"lines": ["x"], "facts": [], "cta_label": None, "cta_url": None, "full_name": None},
    )
    admin = make_principal(permissions=("admin.system.view",))
    page = (await client.get("/admin/mail-log", headers=auth_headers(admin))).json()
    assert page["total"] == 1 and page["items"][0]["status"] == "console" and "<html" in page["items"][0]["body_html"]
    assert (await client.get("/admin/mail-log", headers=auth_headers(user))).status_code == 403


@pytest.mark.parametrize(
    ("address", "reserved"),
    [
        ("officer@demo.example", True),
        ("a@foo.test", True),
        ("a@host.local", True),
        ("a@example.com", True),
        ("a@mail.example.org", True),
        ("someone@gmail.com", False),
        ("x@nic.in", False),
    ],
)
def test_reserved_domains(address, reserved):
    assert is_reserved(address) is reserved


def test_recipient_tag_hides_local_part():
    tag = recipient_tag("Asha.Rao@Gmail.com")
    assert "asha" not in tag.lower() and tag.endswith("@gmail.com")


async def test_unhandled_event_types_are_ignored(client):
    redis = client.app.state.redis
    bus = EventBus(redis, "tender")
    await bus.ensure_group("notification")
    await bus.publish("tender.updated", {"tender_id": "x"})
    assert await bus.process_batch("notification", "t", client.app.state.processor.handlers(), block_ms=10) == 1
    assert await redis.xlen("tenderhub:events:dlq") == 0
    async with client.app.state.db.sessionmaker() as session:
        assert await session.scalar(select(func.count()).select_from(Notification)) == 0
