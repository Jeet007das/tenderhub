"""Bid lifecycle with permission scoping, evaluation (L1, QCBS, MSE preference) and award."""

from __future__ import annotations

import uuid

from httpx import AsyncClient

from .conftest import code, complete_bid, events, expire, h, person, publish_tender, submitted_bid


async def test_bid_lifecycle_and_scoping(client: AsyncClient) -> None:
    buyer_org = uuid.uuid4()
    off = person("procurement_officer", org_id=buyer_org)
    evaluator = person("evaluator", org_id=buyer_org)
    t = await publish_tender(client, off)
    vendor = person("bidder", name="Alpha Constructions")
    rival = person("bidder", name="Beta Builders")
    auditor = person("auditor")

    # The buyer can't bid on its own tender.
    assert (await client.post(f"/tenders/{t['id']}/bids", headers=h(off))).status_code == 403

    r = await client.post(f"/tenders/{t['id']}/bids", headers=h(vendor))
    assert r.status_code == 200, r.text
    bid = r.json()
    assert bid["status"] == "draft"
    assert [c["criterion_id"] for c in bid["technical"]["compliance"]] == ["fin-1"]
    # Starting again returns the same draft.
    assert (await client.post(f"/tenders/{t['id']}/bids", headers=h(vendor))).json()["id"] == bid["id"]

    r = await client.post(f"/bids/{bid['id']}/submit", headers=h(vendor))
    assert r.status_code == 422
    assert code(r) == "bid_validation"
    fields = {d["field"] for d in r.json()["error"]["details"]}
    assert {"declarations.accept_terms", "emd.mode", "financial", "technical.compliance.fin-1"} <= fields

    r = await client.patch(f"/bids/{bid['id']}", json=complete_bid(0.95), headers=h(vendor))
    assert r.status_code == 200, r.text
    assert r.json()["financial"]["total_amount"] == 11_210_000  # 0.95 x 10M + 18% GST
    r = await client.post(f"/bids/{bid['id']}/submit", headers=h(vendor))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "submitted"
    assert any(e["bid_id"] == bid["id"] for e in await events("bid.submitted"))

    # Bidders see only their own bids.
    assert (await client.get(f"/bids/{bid['id']}", headers=h(rival))).status_code == 404
    mine = (await client.get("/bids/mine", headers=h(vendor))).json()
    assert [b["id"] for b in mine["items"]] == [bid["id"]]
    assert (await client.get("/bids/mine", headers=h(rival))).json()["items"] == []
    detail = (await client.get(f"/tenders/{t['id']}", headers=h(vendor))).json()
    assert detail["viewer"]["my_bid"] == {"id": bid["id"], "status": "submitted"}

    # Before the deadline, bids are sealed even to the buyer.
    r = await client.get(f"/tenders/{t['id']}/bids", headers=h(evaluator))
    assert r.status_code == 409
    assert code(r) == "bids_sealed"
    assert (await client.get(f"/bids/{bid['id']}", headers=h(evaluator))).status_code == 404

    # Withdraw, then re-submit before the deadline.
    r = await client.post(f"/bids/{bid['id']}/withdraw", headers=h(vendor))
    assert r.json()["status"] == "withdrawn"
    assert any(e["bid_id"] == bid["id"] for e in await events("bid.withdrawn"))
    r = await client.post(f"/tenders/{t['id']}/bids", headers=h(vendor))
    assert r.json()["status"] == "draft"
    assert (await client.post(f"/bids/{bid['id']}/submit", headers=h(vendor))).status_code == 200
    rival_bid = await submitted_bid(client, rival, t["id"], 1.02)

    await expire(t["id"])
    # After the deadline: no edits, the buyer sees bids but not prices until financial opening.
    assert (await client.patch(f"/bids/{bid['id']}", json=complete_bid(0.5), headers=h(vendor))).status_code == 409
    r = await client.get(f"/tenders/{t['id']}/bids", headers=h(evaluator))
    assert r.status_code == 200, r.text
    rows = {b["id"]: b for b in r.json()}
    assert set(rows) == {bid["id"], rival_bid}
    assert all(b["financial"] is None and b["total_amount"] is None for b in rows.values())
    r = await client.get(f"/bids/{bid['id']}", headers=h(evaluator))
    assert r.status_code == 200 and r.json()["financial"] is None
    # Other buyers never see them; auditors do.
    assert (await client.get(f"/tenders/{t['id']}/bids", headers=h(person("evaluator")))).status_code == 403
    assert (await client.get(f"/bids/{bid['id']}", headers=h(auditor))).status_code == 200


async def test_l1_evaluation_with_mse_preference_and_award(client: AsyncClient) -> None:
    buyer_org = uuid.uuid4()
    off = person("procurement_officer", org_id=buyer_org)
    evaluator = person("evaluator", org_id=buyer_org)
    t = await publish_tender(client, off, mse_preference=True)
    vendors = {name: person("bidder", name=name) for name in ("Lowest", "MseNear", "MseFar", "Big", "Failed")}
    ids = {
        "Lowest": await submitted_bid(client, vendors["Lowest"], t["id"], 0.90),
        "MseNear": await submitted_bid(client, vendors["MseNear"], t["id"], 1.00, msme=True),  # 11.1% above L1
        "MseFar": await submitted_bid(client, vendors["MseFar"], t["id"], 1.05, msme=True),  # 16.7% above L1
        "Big": await submitted_bid(client, vendors["Big"], t["id"], 0.95),
        "Failed": await submitted_bid(client, vendors["Failed"], t["id"], 0.80),
    }
    # Can't open before the deadline.
    assert (await client.post(f"/tenders/{t['id']}/open-technical", headers=h(off))).status_code == 409
    await expire(t["id"])
    r = await client.post(f"/tenders/{t['id']}/open-technical", headers=h(off))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "under_evaluation"

    for name, bid_id in ids.items():
        if name == "Big":
            continue
        r = await client.post(
            f"/bids/{bid_id}/evaluate",
            json={"qualified": name != "Failed", "remarks": "Checked documents."},
            headers=h(evaluator),
        )
        assert r.status_code == 200, r.text

    r = await client.post(f"/tenders/{t['id']}/open-financial", headers=h(off))
    assert r.status_code == 409
    assert code(r) == "evaluation_pending"
    await client.post(f"/bids/{ids['Big']}/evaluate", json={"qualified": True}, headers=h(evaluator))
    # Evaluators can't open financial bids or award.
    assert (await client.post(f"/tenders/{t['id']}/open-financial", headers=h(evaluator))).status_code == 403

    r = await client.post(f"/tenders/{t['id']}/open-financial", headers=h(off))
    assert r.status_code == 200, r.text
    ranked = {b["id"]: b for b in r.json()}
    assert ranked[ids["Lowest"]]["rank"] == 1
    assert ranked[ids["Big"]]["rank"] == 2
    assert ranked[ids["MseNear"]]["rank"] == 3
    assert ranked[ids["MseFar"]]["rank"] == 4
    assert ranked[ids["Failed"]]["rank"] is None
    assert ranked[ids["MseNear"]]["mse_preference_eligible"] is True
    assert ranked[ids["MseFar"]]["mse_preference_eligible"] is False
    assert ranked[ids["Big"]]["mse_preference_eligible"] is False
    assert ranked[ids["Lowest"]]["financial"]["total_amount"] == 10_620_000
    assert ranked[ids["Lowest"]]["evaluation"]["fin_score"] == 100

    # The disqualified bid can't win.
    r = await client.post(
        f"/tenders/{t['id']}/award", json={"bid_id": ids["Failed"], "amount": 9_440_000}, headers=h(off)
    )
    assert r.status_code == 422
    r = await client.post(
        f"/tenders/{t['id']}/award",
        json={"bid_id": ids["Lowest"], "amount": 10_620_000, "remarks": "L1"},
        headers=h(off),
    )
    assert r.status_code == 200, r.text
    detail = r.json()
    assert detail["status"] == "awarded"
    assert detail["award"]["vendor_org_name"] == "Lowest"
    assert detail["award"]["amount"] == 10_620_000
    assert any(e["bid_id"] == ids["Lowest"] for e in await events("tender.awarded"))

    statuses = {
        name: (await client.get(f"/bids/{bid_id}", headers=h(vendors[name]))).json()["status"]
        for name, bid_id in ids.items()
    }
    assert statuses == {
        "Lowest": "awarded",
        "MseNear": "not_awarded",
        "MseFar": "not_awarded",
        "Big": "not_awarded",
        "Failed": "disqualified",
    }


async def test_qcbs_ranking_and_min_technical_score(client: AsyncClient) -> None:
    buyer_org = uuid.uuid4()
    off = person("procurement_officer", org_id=buyer_org)
    evaluator = person("evaluator", org_id=buyer_org)
    t = await publish_tender(
        client, off, evaluation_method="qcbs", tech_weight=70, fin_weight=30, min_tech_score=60, mse_preference=False
    )
    cheap = await submitted_bid(client, person("bidder", name="Cheap"), t["id"], 0.80)
    strong = await submitted_bid(client, person("bidder", name="Strong"), t["id"], 1.00)
    weak = await submitted_bid(client, person("bidder", name="Weak"), t["id"], 0.75)
    await expire(t["id"])
    await client.post(f"/tenders/{t['id']}/open-technical", headers=h(off))

    r = await client.post(f"/bids/{cheap}/evaluate", json={"qualified": True}, headers=h(evaluator))
    assert r.status_code == 422  # QCBS needs a technical score
    for bid_id, score in ((cheap, 65), (strong, 95), (weak, 50)):
        r = await client.post(
            f"/bids/{bid_id}/evaluate", json={"qualified": True, "tech_score": score}, headers=h(evaluator)
        )
        assert r.status_code == 200, r.text

    r = await client.post(f"/tenders/{t['id']}/open-financial", headers=h(off))
    assert r.status_code == 200, r.text
    rows = {b["id"]: b for b in r.json()}
    # fin = lowest/price x 100 among qualified; total = 0.7 tech + 0.3 fin.
    assert rows[weak]["status"] == "disqualified"  # below the 60-point minimum
    assert rows[cheap]["evaluation"]["fin_score"] == 100
    assert rows[strong]["evaluation"]["fin_score"] == 80
    assert rows[strong]["evaluation"]["total_score"] == 90.5  # 0.7*95 + 0.3*80
    assert rows[cheap]["evaluation"]["total_score"] == 75.5  # 0.7*65 + 0.3*100
    assert rows[strong]["rank"] == 1 and rows[cheap]["rank"] == 2
