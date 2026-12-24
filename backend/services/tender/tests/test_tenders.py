"""Tender search, publish (GFR checks, separation of duties), corrigenda, watch and clarifications."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from tender_service.main import app
from tenderhub_common.features import FeatureState
from tenderhub_common.reference import STATE_BY_CODE

from .conftest import code, events, full_tender, h, iso, person, publish_tender

BUYER = uuid.uuid4()


def officer() -> object:
    return person("procurement_officer", org_id=BUYER, name="Maharashtra PWD Test")


def district(state: str) -> str:
    return STATE_BY_CODE[state].districts[0]


# ---------- search ----------


async def test_search_full_text_facets_and_sort(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER, name="Search Buyer")
    a = await publish_tender(client, off, title="Quokkaflux bridge over river", estimated_value=11_800_000)
    b = await publish_tender(
        client,
        off,
        title="Quokkaflux highway widening",
        state_code="KA",
        district=district("KA"),
        domain_key="roads-highways",
        category="New Roads",
        estimated_value=50_000_000,
        emd_amount=1_000_000,
    )
    c = await publish_tender(
        client,
        off,
        title="Quokkaflux school building",
        description="Quokkaflux campus with classrooms.",
        category="Buildings",
        estimated_value=2_000_000,
        emd_amount=40_000,
    )
    viewer = person("bidder")

    r = await client.get("/tenders/search", params={"q": "quokkaflux"}, headers=h(viewer))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] == 3
    assert {i["id"] for i in body["items"]} == {a["id"], b["id"], c["id"]}

    # Facets honour every filter except their own dimension.
    r = await client.get("/tenders/search", params={"q": "quokkaflux", "states": "MH"}, headers=h(viewer))
    body = r.json()
    assert body["total"] == 2
    states = {f["key"]: f["count"] for f in body["facets"]["states"]}
    assert states == {"MH": 2, "KA": 1}
    domains = {f["key"]: f["count"] for f in body["facets"]["domains"]}
    assert domains == {"civil-works": 2}
    assert all(f["label"] for f in body["facets"]["states"])

    r = await client.get("/tenders/search", params={"q": "quokkaflux", "sort": "value_desc"}, headers=h(viewer))
    assert [i["id"] for i in r.json()["items"]] == [b["id"], a["id"], c["id"]]
    r = await client.get("/tenders/search", params={"q": "quokkaflux", "sort": "value_asc"}, headers=h(viewer))
    assert r.json()["items"][0]["id"] == c["id"]

    r = await client.get(
        "/tenders/search",
        params={"q": "quokkaflux", "min_value": 5_000_000, "max_value": 20_000_000},
        headers=h(viewer),
    )
    assert [i["id"] for i in r.json()["items"]] == [a["id"]]

    # Websearch syntax: a minus excludes.
    r = await client.get("/tenders/search", params={"q": "quokkaflux -highway"}, headers=h(viewer))
    assert {i["id"] for i in r.json()["items"]} == {a["id"], c["id"]}

    # Typo tolerance through trigram similarity on the title.
    r = await client.get("/tenders/search", params={"q": "Quokkaflux bridg over rivr"}, headers=h(viewer))
    assert a["id"] in {i["id"] for i in r.json()["items"]}


async def test_exact_reference_ranks_first_and_suggest(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER, name="Reference Buyer")
    t = await publish_tender(client, off, title="Zebravolt substation upgrade")
    await publish_tender(client, off, title=f"Zebravolt works mentioning {t['reference_no']}")
    viewer = person("bidder")
    r = await client.get("/tenders/search", params={"q": t["reference_no"]}, headers=h(viewer))
    assert r.status_code == 200
    assert r.json()["items"][0]["id"] == t["id"]

    r = await client.get("/tenders/suggest", params={"q": "zebravo"}, headers=h(viewer))
    assert r.status_code == 200
    assert any("Zebravolt" in s["title"] for s in r.json())


async def test_search_never_returns_drafts(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    r = await client.post("/tenders", json=full_tender(title="Xylodraft secret works"), headers=h(off))
    assert r.status_code == 201
    r = await client.get("/tenders/search", params={"q": "xylodraft", "statuses": "draft"}, headers=h(off))
    assert r.json()["total"] == 0
    # The owner still sees the draft under /tenders/mine; another org can't open it.
    r = await client.get("/tenders/mine", params={"status": "draft"}, headers=h(off))
    assert any(i["title"] == "Xylodraft secret works" for i in r.json()["items"])


# ---------- create / publish ----------


async def test_vendor_cannot_create_and_draft_is_private(client: AsyncClient) -> None:
    r = await client.post("/tenders", json=full_tender(), headers=h(person("bidder")))
    assert r.status_code == 403
    off = person("procurement_officer", org_id=BUYER)
    r = await client.post("/tenders", json={"title": "Half-finished draft"}, headers=h(off))
    assert r.status_code == 201
    draft = r.json()
    assert draft["status"] == "draft"
    assert draft["viewer"]["can_edit"] and draft["viewer"]["can_publish"]
    assert (await client.get(f"/tenders/{draft['id']}", headers=h(person("bidder")))).status_code == 404


async def test_wizard_saves_with_blank_and_read_only_fields(client: AsyncClient) -> None:
    """The wizard sends empty fields as null and echoes the reference number back: neither may break a save."""
    off = person("procurement_officer", org_id=BUYER)
    r = await client.post(
        "/tenders",
        json={"title": "Draft with blank contact", "summary": None, "contact_name": None, "contact_email": None},
        headers=h(off),
    )
    assert r.status_code == 201, r.text
    draft = r.json()
    assert draft["contact_email"] == off.email
    assert draft["contact_name"] == off.name
    reference = draft["reference_no"]

    blanks = {
        "reference_no": "MY-OWN/1",
        "summary": None,
        "description": None,
        "covers": None,
        "reverse_auction": None,
        "eligibility": None,
        "tags": None,
    }
    r = await client.patch(f"/tenders/{draft['id']}", json=blanks, headers=h(off))
    assert r.status_code == 200, r.text
    saved = r.json()
    assert saved["reference_no"] == reference
    assert saved["summary"] == ""
    assert saved["description"] == ""
    assert saved["covers"] == draft["covers"]
    assert saved["reverse_auction"] is draft["reverse_auction"]
    assert saved["contact_email"] == off.email


async def test_district_must_belong_to_state(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    r = await client.post("/tenders", json=full_tender(district=district("KA")), headers=h(off))
    assert r.status_code == 422
    assert code(r) == "validation_error"


async def test_publish_gfr_validation(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    soon = datetime.now(UTC) + timedelta(days=10)
    r = await client.post(
        "/tenders",
        json=full_tender(
            description=None,
            bid_submission_end=iso(soon),
            bid_opening_at=iso(soon - timedelta(hours=1)),
            evaluation_method="qcbs",
            tech_weight=85,
            fin_weight=15,
        ),
        headers=h(off),
    )
    assert r.status_code == 201, r.text
    tender_id = r.json()["id"]
    r = await client.post(f"/tenders/{tender_id}/publish", headers=h(off))
    assert r.status_code == 422
    assert code(r) == "publish_validation"
    fields = {d["field"] for d in r.json()["error"]["details"]}
    assert {"description", "bid_submission_end", "bid_opening_at", "tech_weight"} <= fields

    end = datetime.now(UTC) + timedelta(days=25)
    fix = {
        "description": "Now complete.",
        "bid_submission_end": iso(end),
        "bid_opening_at": iso(end + timedelta(hours=1)),
        "tech_weight": 70,
        "fin_weight": 30,
        "emd_amount": 10_000,  # under 2%: a warning, not an error
        "tender_fee": 1_180,
    }
    r = await client.patch(f"/tenders/{tender_id}", json=fix, headers=h(off))
    assert r.status_code == 200, r.text
    r = await client.post(f"/tenders/{tender_id}/publish", headers=h(off))
    assert r.status_code == 200, r.text
    result = r.json()
    assert result["tender"]["status"] == "published"
    assert {w["field"] for w in result["warnings"]} >= {"emd_amount", "tender_fee"}
    assert any(e["tender_id"] == tender_id for e in await events("tender.published"))
    assert any(e["entity_id"] == tender_id for e in await events("audit.recorded"))

    # Published tenders can't be edited or re-published.
    assert (await client.patch(f"/tenders/{tender_id}", json={"title": "x" * 5}, headers=h(off))).status_code == 409
    assert (await client.post(f"/tenders/{tender_id}/publish", headers=h(off))).status_code == 409


async def test_global_tender_needs_28_days(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    end = datetime.now(UTC) + timedelta(days=24)
    r = await client.post(
        "/tenders",
        json=full_tender(tender_type="global", bid_submission_end=iso(end), bid_opening_at=iso(end)),
        headers=h(off),
    )
    r = await client.post(f"/tenders/{r.json()['id']}/publish", headers=h(off))
    assert r.status_code == 422
    assert "28 days" in r.json()["error"]["details"][0]["message"]


async def test_separation_of_duties(client: AsyncClient) -> None:
    creator = person("procurement_officer", org_id=BUYER)
    colleague = person("procurement_officer", org_id=BUYER)
    outsider = person("procurement_officer")
    r = await client.post("/tenders", json=full_tender(), headers=h(creator))
    tender_id = r.json()["id"]
    await app.state.features.publish({"separation_of_duties": FeatureState(enabled=True)})
    try:
        r = await client.post(f"/tenders/{tender_id}/publish", headers=h(creator))
        assert r.status_code == 403
        assert code(r) == "separation_of_duties"
        assert (await client.post(f"/tenders/{tender_id}/publish", headers=h(outsider))).status_code == 404
        r = await client.post(f"/tenders/{tender_id}/publish", headers=h(colleague))
        assert r.status_code == 200, r.text
    finally:
        await app.state.features.publish({})


# ---------- corrigenda / cancel ----------


async def test_corrigendum_records_diffs(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    t = await publish_tender(client, off)
    old_end = t["bid_submission_end"]
    new_end = datetime.now(UTC) + timedelta(days=45)
    r = await client.post(
        f"/tenders/{t['id']}/corrigenda",
        json={
            "summary": "Deadline extended and value revised.",
            "changes": {
                "bid_submission_end": iso(new_end),
                "bid_opening_at": iso(new_end + timedelta(hours=2)),
                "estimated_value": 12_500_000,
            },
        },
        headers=h(off),
    )
    assert r.status_code == 200, r.text
    detail = r.json()
    assert detail["estimated_value"] == 12_500_000
    corrigendum = detail["corrigenda"][0]
    assert corrigendum["number"] == 1
    diffs = {c["field"]: c for c in corrigendum["changes"]}
    assert diffs["estimated_value"]["old"] == 11_800_000
    assert diffs["estimated_value"]["new"] == 12_500_000
    assert diffs["estimated_value"]["label"] == "Estimated value"
    assert datetime.fromisoformat(diffs["bid_submission_end"]["old"]) == datetime.fromisoformat(old_end)
    assert any(e["tender_id"] == t["id"] for e in await events("tender.corrigendum_issued"))

    # Unknown or locked fields are refused; other organisations can't issue corrigenda.
    r = await client.post(
        f"/tenders/{t['id']}/corrigenda",
        json={"summary": "Change buyer.", "changes": {"buyer_org_name": "X"}},
        headers=h(off),
    )
    assert r.status_code == 422
    r = await client.post(
        f"/tenders/{t['id']}/corrigenda",
        json={"summary": "Sneaky change.", "changes": {"estimated_value": 1}},
        headers=h(person("procurement_officer")),
    )
    assert r.status_code == 403


async def test_cancel(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    t = await publish_tender(client, off)
    r = await client.post(f"/tenders/{t['id']}/cancel", json={"reason": "Scope changed."}, headers=h(off))
    assert r.status_code == 200
    assert r.json()["status"] == "cancelled"
    assert any(e["tender_id"] == t["id"] for e in await events("tender.cancelled"))


# ---------- watch / clarifications ----------


async def test_watch_and_viewer_context(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    t = await publish_tender(client, off)
    vendor = person("bidder")
    r = await client.get(f"/tenders/{t['id']}", headers=h(vendor))
    viewer = r.json()["viewer"]
    assert viewer == {**viewer, "is_watched": False, "can_bid": True, "can_edit": False, "can_evaluate": False}
    assert (await client.post(f"/tenders/{t['id']}/watch", headers=h(vendor))).json() == {"is_watched": True}
    r = await client.get(f"/tenders/{t['id']}", headers=h(vendor))
    assert r.json()["viewer"]["is_watched"] is True
    r = await client.get("/watchlist", headers=h(vendor))
    assert [i["id"] for i in r.json()["items"]] == [t["id"]]
    assert (await client.delete(f"/tenders/{t['id']}/watch", headers=h(vendor))).json() == {"is_watched": False}


async def test_clarifications_visibility(client: AsyncClient) -> None:
    off = person("procurement_officer", org_id=BUYER)
    t = await publish_tender(client, off)
    asker = person("bidder", name="Asker Infra")
    other = person("bidder", name="Other Infra")
    r = await client.post(
        f"/tenders/{t['id']}/clarifications", json={"question": "Is the steel grade negotiable?"}, headers=h(asker)
    )
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    assert (
        await client.post(f"/tenders/{t['id']}/clarifications", json={"question": "Own question?"}, headers=h(off))
    ).status_code == 403

    assert (await client.get(f"/tenders/{t['id']}/clarifications", headers=h(other))).json() == []
    mine = (await client.get(f"/tenders/{t['id']}/clarifications", headers=h(asker))).json()
    assert len(mine) == 1 and mine[0]["mine"] is True
    buyer_view = (await client.get(f"/tenders/{t['id']}/clarifications", headers=h(off))).json()
    assert buyer_view[0]["asked_by_label"] == "Asker Infra"

    r = await client.post(f"/clarifications/{cid}/answer", json={"answer": "No, Fe500D only."}, headers=h(off))
    assert r.status_code == 200
    public = (await client.get(f"/tenders/{t['id']}/clarifications", headers=h(other))).json()
    assert public[0]["answer"] == "No, Fe500D only."
    assert public[0]["asked_by_label"] != "Asker Infra"  # bidders stay anonymous to each other
    assert any(e["clarification_id"] == cid for e in await events("clarification.answered"))
