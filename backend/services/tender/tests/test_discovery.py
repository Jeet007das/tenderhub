"""Metrics, saved searches, calendar, recommendations, export, internal API and the close loop."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from tender_service.main import app
from tender_service.tasks import close_expired
from tenderhub_common.demo import VENDOR_ORGS
from tenderhub_common.testing import internal_headers

from .conftest import events, expire, h, person, publish_tender, submitted_bid


async def test_meta(client: AsyncClient) -> None:
    viewer = person("viewer")
    states = (await client.get("/meta/states", headers=h(viewer))).json()
    assert len(states) == 36
    assert len((await client.get("/meta/domains", headers=h(viewer))).json()) == 22
    enums = (await client.get("/meta/enums", headers=h(viewer))).json()
    assert {"tender_statuses", "bid_statuses", "tender_types"} <= set(enums)


async def test_metrics(client: AsyncClient) -> None:
    buyer_org = uuid.uuid4()
    off = person("procurement_officer", org_id=buyer_org)
    t = await publish_tender(client, off, title="Metricsville water works")
    vendor = person("bidder")
    await submitted_bid(client, vendor, t["id"], 0.9)

    r = await client.get("/metrics/overview", headers=h(off))
    assert r.status_code == 200, r.text
    overview = r.json()
    assert overview["active_tenders"] >= 1
    assert overview["states_covered"] >= 1
    assert len(overview["trend"]) >= 6
    assert overview["my"]["published"] >= 1

    by_state = (await client.get("/metrics/by-state", headers=h(off))).json()
    assert len(by_state) == 36
    mh = next(s for s in by_state if s["state_code"] == "MH")
    assert mh["active"] >= 1 and mh["tile_x"] >= 0

    by_domain = (await client.get("/metrics/by-domain", params={"states": "MH"}, headers=h(off))).json()
    assert any(d["domain_key"] == "civil-works" and d["count"] >= 1 for d in by_domain)
    status = (await client.get("/metrics/status", headers=h(off))).json()
    assert any(s["status"] == "published" for s in status)
    for path in ("/metrics/timeline", "/metrics/closing-soon", "/metrics/top-buyers", "/metrics/value-distribution"):
        assert (await client.get(path, headers=h(off))).status_code == 200, path

    # Market intelligence is gated by its own permission.
    assert (await client.get("/metrics/market", headers=h(person("viewer")))).status_code == 403
    assert (await client.get("/metrics/market", headers=h(person("auditor")))).status_code == 200

    bidder = (await client.get("/metrics/bidder", headers=h(vendor))).json()
    assert bidder["pending"] == 1 and bidder["submitted"] == 1


async def test_saved_searches_and_alert_matches(client: AsyncClient) -> None:
    user = person("bidder")
    r = await client.post(
        "/saved-searches",
        json={"name": "Pune bridges", "filters": {"q": "Savedsearchia", "states": ["MH"]}, "alert_frequency": "daily"},
        headers=h(user),
    )
    assert r.status_code == 201, r.text
    saved = r.json()
    assert saved["new_matches"] == 0

    off = person("procurement_officer", org_id=uuid.uuid4())
    t = await publish_tender(client, off, title="Savedsearchia bridge repairs")
    listed = (await client.get("/saved-searches", headers=h(user))).json()
    assert listed[0]["new_matches"] == 1
    # Other users can't see or change it.
    assert (await client.get("/saved-searches", headers=h(person("bidder")))).json() == []
    assert (
        await client.patch(f"/saved-searches/{saved['id']}", json={"name": "Hijack"}, headers=h(person("bidder")))
    ).status_code == 404

    # Notification asks, per published tender, which saved searches it matches.
    r = await client.get("/internal/saved-searches/matches", params={"tender_id": t["id"]}, headers=internal_headers())
    assert r.status_code == 200, r.text
    match = next(m for m in r.json() if m["saved_search_id"] == saved["id"])
    assert match["user_id"] == str(user.user_id)
    assert match["alert_frequency"] == "daily"
    other = await publish_tender(client, off, title="Unrelated canal lining")
    r = await client.get(
        "/internal/saved-searches/matches", params={"tender_id": other["id"]}, headers=internal_headers()
    )
    assert all(m["saved_search_id"] != saved["id"] for m in r.json())

    r = await client.patch(f"/saved-searches/{saved['id']}", json={"alert_enabled": False}, headers=h(user))
    assert r.json()["alert_enabled"] is False and r.json()["last_alerted_at"] is not None
    assert (await client.delete(f"/saved-searches/{saved['id']}", headers=h(user))).status_code == 204

    # Filters are normalised: unknown keys are dropped, invalid values refused.
    r = await client.post(
        "/saved-searches", json={"name": "Odd", "filters": {"drop": "table", "states": "MH,KA"}}, headers=h(user)
    )
    assert r.status_code == 201 and r.json()["filters"] == {"states": ["MH", "KA"]}
    r = await client.post("/saved-searches", json={"name": "Bad", "filters": {"sort": "random"}}, headers=h(user))
    assert r.status_code == 422


async def test_calendar_and_export(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=uuid.uuid4())
    t = await publish_tender(
        client, off, title="Calendaria works", prebid_meeting_at=(datetime.now(UTC) + timedelta(days=5)).isoformat()
    )
    start = datetime.now(UTC).date().isoformat()
    end = (datetime.now(UTC) + timedelta(days=60)).date().isoformat()
    r = await client.get("/calendar", params={"from": start, "to": end, "scope": "mine"}, headers=h(off))
    assert r.status_code == 200, r.text
    kinds = {e["type"] for e in r.json() if e["tender_id"] == t["id"]}
    assert {"bid_submission_end", "bid_opening", "prebid_meeting"} <= kinds

    r = await client.get("/tenders/export.csv", params={"q": "Calendaria"}, headers=h(off))
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    assert t["reference_no"] in r.text


async def test_recommendations_fall_back_to_demo_profile(client: AsyncClient) -> None:
    sahyadri = next(v for v in VENDOR_ORGS if "Sahyadri" in v.name)
    off = person("procurement_officer", org_id=uuid.uuid4())
    await publish_tender(client, off, title="Recommendia bridge in Maharashtra")
    vendor = person("bidder", org_id=sahyadri.id, name=sahyadri.name)
    r = await client.get("/recommendations", headers=h(vendor))
    assert r.status_code == 200, r.text
    recs = r.json()
    assert recs and recs[0]["match_score"] >= recs[-1]["match_score"]
    assert all(rec["reasons"] for rec in recs)


async def test_internal_api_requires_token(client: AsyncClient) -> None:
    assert (await client.get("/internal/tenders")).status_code in (401, 403)
    off = person("procurement_officer", org_id=uuid.uuid4())
    t = await publish_tender(client, off)
    watcher = person("bidder")
    await client.post(f"/tenders/{t['id']}/watch", headers=h(watcher))
    r = await client.get(f"/internal/tenders/{t['id']}", headers=internal_headers())
    assert r.status_code == 200 and r.json()["reference_no"] == t["reference_no"]
    r = await client.get(f"/internal/tenders/{t['id']}/watchers", headers=internal_headers())
    assert str(watcher.user_id) in r.text
    since = (datetime.now(UTC) - timedelta(minutes=5)).isoformat()
    r = await client.get("/internal/tenders", params={"updated_since": since}, headers=internal_headers())
    assert any(i["id"] == t["id"] for i in r.json()["items"])


async def test_close_loop_closes_expired_tenders(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=uuid.uuid4())
    t = await publish_tender(client, off)
    await expire(t["id"])
    closed = await close_expired(app)
    assert closed >= 1
    assert (await client.get(f"/tenders/{t['id']}", headers=h(off))).json()["status"] == "closed"
    assert any(e["tender_id"] == t["id"] for e in await events("tender.closed"))
    assert await close_expired(app) == 0
