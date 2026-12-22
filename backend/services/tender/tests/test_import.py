"""CSV import of real tenders: preview, import, re-import with corrigenda, drafts, permissions and limits."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient, Response
from tender_service import importer

from .conftest import code, events, h, person, publish_tender

ADMIN = person("admin", name="Import Admin")
BUYER = uuid.uuid4()
OFFICER = person("procurement_officer", org_id=BUYER, name="Import Buyer")
VENDOR = person("bidder")

CPPP_HEADERS = [
    "Sl.No",
    "Tender Reference Number",
    "Tender Title",
    "Organisation Chain",
    "State",
    "District",
    "Product Category",
    "Tender Value in ₹",
    "EMD Amount in ₹",
    "Tender Fee in ₹",
    "e-Published Date",
    "Bid Submission End Date",
    "Bid Opening Date",
    "Tender Type",
    "Tender Category",
    "Portal",
    "URL",
]


def ist(days: float, fmt: str = "%d-%b-%Y %I:%M %p") -> str:
    return (datetime.now(UTC) + timedelta(days=days)).astimezone(importer.IST).strftime(fmt)


def csv_text(headers: list[str], rows: list[list[str]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(headers)
    writer.writerows(rows)
    return out.getvalue()


async def upload(
    client: AsyncClient,
    who: Any,
    text: str | bytes,
    *,
    mode: str = "listing",
    dry_run: bool = True,
    filename: str = "tenders.csv",
    portal: str | None = None,
) -> Response:
    data = {"mode": mode, "dry_run": "true" if dry_run else "false"}
    if portal:
        data["source_portal"] = portal
    body = text.encode() if isinstance(text, str) else text
    return await client.post("/tenders/import", files={"file": (filename, body, "text/csv")}, data=data, headers=h(who))


def cppp_rows(tag: str) -> list[list[str]]:
    return [
        [
            "1",
            f"PWD/{tag}/1",
            f"Construction of CC road {tag} in Ward 12",
            "Public Works Department||Pune Circle",
            "Maharashtra",
            "Pune",
            "New Roads",
            "₹1,25,00,000",
            "2.5 Lakh",
            "1,180",
            ist(-1),
            ist(20),
            ist(21),
            "Open Tender",
            "Works",
            "CPPP",
            f"https://eprocure.gov.in/tender/{tag}/1",
        ],
        [
            "2",
            f"OREDA/{tag}/2",
            f"Supply of solar street lights {tag}",
            "Odisha Renewable Energy Agency",
            "Orissa",
            "Unknown District",
            "",
            "1.5 Cr",
            "NA",
            "0",
            "",
            ist(15, "%d/%m/%Y"),
            "",
            "Limited",
            "Goods",
            "",
            "",
        ],
        [
            "3",
            f"BAD/{tag}/3",
            "Bad row",
            "Dept",
            "Atlantis",
            "",
            "",
            "ten lakh",
            "",
            "",
            "",
            "soon",
            "",
            "",
            "",
            "",
            "",
        ],
        [
            "4",
            f"PWD/{tag}/1",
            "Repeated reference",
            "Dept",
            "MH",
            "",
            "",
            "",
            "",
            "",
            "",
            ist(10),
            "",
            "",
            "",
            "",
            "",
        ],
        [
            "5",
            f"TNHB/{tag}/5",
            f"Construction of housing quarters {tag}",
            "Tamil Nadu Housing Board",
            "Tamil Nadu",
            "",
            "",
            "",
            "",
            "",
            "",
            ist(-3, "%d-%m-%Y %H:%M"),
            "",
            "",
            "",
            "",
            "",
        ],
    ]


async def test_template_and_columns(client: AsyncClient) -> None:
    r = await client.get("/tenders/import/template.csv", headers=h(OFFICER))
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    assert r.text.startswith("\ufeffreference_no,title,buyer")
    assert "SAMPLE/" in r.text

    r = await client.get("/tenders/import/columns", headers=h(ADMIN))
    assert r.status_code == 200
    by_field = {c["field"]: c for c in r.json()}
    assert by_field["reference_no"]["required_for"] == ["listing", "draft"]
    assert "Tender Reference Number" in by_field["reference_no"]["aliases"]
    assert by_field["buyer"]["required_for"] == ["listing"]

    for path in ("/tenders/import/template.csv", "/tenders/import/columns", "/tenders/import/batches"):
        r = await client.get(path, headers=h(VENDOR))
        assert r.status_code == 403, path


async def test_preview_reports_each_row_without_saving(client: AsyncClient) -> None:
    tag = uuid.uuid4().hex[:6].upper()
    r = await upload(client, ADMIN, csv_text(CPPP_HEADERS, cppp_rows(tag)), portal="CPPP")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["dry_run"] is True
    assert body["batch_id"] is None
    assert body["ignored_columns"] == ["Sl.No"]
    assert body["summary"] == {
        "total": 5,
        "valid": 3,
        "errors": 2,
        "create": 3,
        "update": 0,
        "unchanged": 0,
        "warnings": 2,
    }
    rows = {row["row"]: row for row in body["rows"]}
    assert rows[2]["action"] == "create"
    assert rows[2]["state_code"] == "MH"
    assert rows[2]["status"] == "published"
    assert rows[3]["state_code"] == "OD"
    assert any(w["field"] == "district" for w in rows[3]["warnings"])
    assert rows[4]["action"] == "error"
    assert {e["field"] for e in rows[4]["errors"]} >= {"state", "estimated_value", "bid_submission_end"}
    assert rows[5]["errors"] == [{"field": "reference_no", "message": "Repeats row 2."}]
    assert rows[6]["status"] == "closed"

    r = await client.get("/tenders/search", params={"q": tag}, headers=h(VENDOR))
    assert r.json()["total"] == 0  # a preview saves nothing


async def test_import_creates_external_listings(client: AsyncClient) -> None:
    tag = uuid.uuid4().hex[:6].upper()
    r = await upload(client, ADMIN, csv_text(CPPP_HEADERS, cppp_rows(tag)), dry_run=False, portal="CPPP")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["batch_id"]
    created = {row["reference_no"]: row["tender_id"] for row in body["rows"] if row["action"] == "create"}
    assert len(created) == 3

    r = await client.get("/tenders/search", params={"q": f"road {tag}"}, headers=h(VENDOR))
    item = next(i for i in r.json()["items"] if i["reference_no"] == f"PWD/{tag}/1")
    assert item["source"] == "import"
    assert item["source_portal"] == "CPPP"
    assert item["source_url"] == f"https://eprocure.gov.in/tender/{tag}/1"
    assert item["buyer_org_name"] == "Public Works Department||Pune Circle"
    assert item["estimated_value"] == 12_500_000

    tender_id = created[f"PWD/{tag}/1"]
    r = await client.get(f"/tenders/{tender_id}", headers=h(VENDOR))
    assert r.status_code == 200
    detail = r.json()
    assert detail["status"] == "published"
    assert detail["emd_amount"] == 250_000
    assert detail["domain_key"] == "roads-highways"
    assert detail["viewer"]["can_bid"] is False  # bids go to the source portal

    r = await client.post(f"/tenders/{tender_id}/bids", headers=h(VENDOR))
    assert r.status_code == 409
    assert code(r) == "external_tender"
    r = await client.post(
        f"/tenders/{tender_id}/clarifications", json={"question": "Is the BOQ final for this work?"}, headers=h(VENDOR)
    )
    assert r.status_code == 409
    assert code(r) == "external_tender"

    closed = await client.get(f"/tenders/{created[f'TNHB/{tag}/5']}", headers=h(VENDOR))
    assert closed.json()["status"] == "closed"

    published = [e for e in await events("tender.published") if e["tender_id"] in created.values()]
    assert {e["reference_no"] for e in published} == {f"PWD/{tag}/1", f"OREDA/{tag}/2"}
    assert all(e["buyer_org_id"] is None for e in published)
    audits = [e for e in await events("audit.recorded") if e.get("entity_id") == body["batch_id"]]
    assert audits and audits[0]["action"] == "tender.imported"

    r = await client.get("/tenders/import/batches", headers=h(ADMIN))
    batch = next(b for b in r.json() if b["id"] == body["batch_id"])
    assert (batch["created_count"], batch["updated_count"], batch["skipped_count"]) == (3, 0, 2)


async def test_reimport_updates_and_records_a_corrigendum(client: AsyncClient) -> None:
    tag = uuid.uuid4().hex[:6].upper()
    headers = ["reference_no", "title", "buyer", "state", "estimated_value", "bid_submission_end", "source_portal"]
    first = [[f"GEM/{tag}/1", f"Supply of desktop computers {tag}", "NIC", "DL", "50 Lakh", ist(10), "GeM"]]
    r = await upload(client, ADMIN, csv_text(headers, first), dry_run=False)
    tender_id = r.json()["rows"][0]["tender_id"]

    r = await upload(client, ADMIN, csv_text(headers, first))
    assert r.json()["rows"][0]["action"] == "unchanged"

    later = ist(17)
    second = [[f"GEM/{tag}/1", f"Supply of desktop computers {tag}", "NIC", "DL", "55 Lakh", later, "GeM"]]
    r = await upload(client, ADMIN, csv_text(headers, second))
    assert r.json()["rows"][0]["action"] == "update"
    assert r.json()["rows"][0]["tender_id"] == tender_id
    r = await upload(client, ADMIN, csv_text(headers, second), dry_run=False)
    assert r.status_code == 200, r.text
    assert r.json()["summary"]["update"] == 1

    r = await client.get(f"/tenders/{tender_id}", headers=h(VENDOR))
    detail = r.json()
    assert detail["estimated_value"] == 5_500_000
    assert len(detail["corrigenda"]) == 1
    corrigendum = detail["corrigenda"][0]
    assert corrigendum["summary"].startswith("Updated from GeM: ")
    assert {c["field"] for c in corrigendum["changes"]} == {"estimated_value", "bid_submission_end"}
    issued = [e for e in await events("tender.corrigendum_issued") if e["tender_id"] == tender_id]
    assert len(issued) == 1


async def test_reference_conflicts_with_platform_tenders(client: AsyncClient) -> None:
    own = await publish_tender(client, OFFICER, title="Officer's own bridge tender")
    headers = ["reference_no", "title", "buyer", "state", "bid_submission_end"]
    r = await upload(client, ADMIN, csv_text(headers, [[own["reference_no"], "Clash", "Dept", "MH", ist(9)]]))
    row = r.json()["rows"][0]
    assert row["action"] == "error"
    assert row["errors"][0]["message"].startswith("Reference number already used")

    r = await upload(
        client, ADMIN, csv_text(headers, [[own["reference_no"], "Clash", "Dept", "MH", ist(9)]]), dry_run=False
    )
    assert r.status_code == 422
    assert code(r) == "nothing_to_import"


async def test_officer_imports_own_drafts(client: AsyncClient) -> None:
    tag = uuid.uuid4().hex[:6].upper()
    headers = ["NIT No", "Name of Work", "State", "Estimated Cost"]
    rows = [[f"NIT/{tag}/1", f"Repair of school building {tag}", "Maharashtra", "18 Lakh"]]

    r = await upload(client, OFFICER, csv_text(headers, rows))
    assert r.status_code == 403  # listing mode is for administrators
    r = await upload(client, OFFICER, csv_text(headers, rows), mode="draft", dry_run=False)
    assert r.status_code == 200, r.text
    row = r.json()["rows"][0]
    assert (row["action"], row["status"]) == ("create", "draft")

    r = await client.get(f"/tenders/{row['tender_id']}", headers=h(OFFICER))
    detail = r.json()
    assert detail["status"] == "draft"
    assert detail["buyer_org_id"] == str(BUYER)
    assert detail["viewer"]["can_edit"] is True
    r = await client.get(f"/tenders/{row['tender_id']}", headers=h(VENDOR))
    assert r.status_code == 404  # drafts stay private

    r = await client.get("/tenders/import/batches", headers=h(OFFICER))
    assert [b["filename"] for b in r.json()] == ["tenders.csv"]
    other = person("procurement_officer")
    r = await client.get("/tenders/import/batches", headers=h(other))
    assert r.json() == []

    r = await upload(client, VENDOR, csv_text(headers, rows), mode="draft")
    assert r.status_code == 403


async def test_file_problems(client: AsyncClient) -> None:
    r = await upload(client, ADMIN, b"PK\x03\x04 not really a sheet", filename="tenders.xlsx")
    assert r.status_code == 415
    assert code(r) == "unsupported_file_type"

    r = await upload(client, ADMIN, "Title,State\nRoad,MH\n")
    assert r.status_code == 422
    assert code(r) == "missing_columns"
    assert {d["field"] for d in r.json()["error"]["details"]} == {"reference_no", "buyer", "bid_submission_end"}

    r = await upload(client, ADMIN, "reference_no,title\n")
    assert r.status_code == 422

    big = "reference_no,title\n" + "R,T\n" * (importer.MAX_ROWS + 1)
    r = await upload(client, ADMIN, big, mode="draft")
    assert r.status_code == 422
    assert code(r) == "too_many_rows"

    r = await upload(client, ADMIN, b"x" * (importer.MAX_BYTES + 10))
    assert r.status_code == 413
    assert code(r) == "file_too_large"

    r = await client.post("/tenders/import", data={"mode": "listing"}, headers=h(ADMIN))
    assert r.status_code in (400, 422)
