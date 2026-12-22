"""The CSV importer's pure parsing: Indian amounts and dates, loose column names, states and domains."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from tender_service import importer

AT = datetime(2026, 12, 22, 6, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("₹1,25,00,000", Decimal("12500000.00")),
        ("Rs. 2,50,000/-", Decimal("250000.00")),
        ("INR 1180", Decimal("1180.00")),
        ("1.25 Cr", Decimal("12500000.00")),
        ("1.5 crore", Decimal("15000000.00")),
        ("50 Lakh", Decimal("5000000.00")),
        ("2.5 lacs", Decimal("250000.00")),
        ("NA", None),
        ("-", None),
    ],
)
def test_parse_money(text: str, expected: Decimal | None) -> None:
    assert importer.parse_money(text) == expected


def test_parse_money_rejects_text_and_negatives() -> None:
    with pytest.raises(ValueError, match="isn't an amount"):
        importer.parse_money("about ten lakh")
    with pytest.raises(ValueError, match="negative"):
        importer.parse_money("-500")


@pytest.mark.parametrize(
    ("text", "expected_utc", "has_time"),
    [
        ("24-Dec-2026 03:00 PM", datetime(2026, 12, 24, 9, 30, tzinfo=UTC), True),
        ("24-12-2026 15:00", datetime(2026, 12, 24, 9, 30, tzinfo=UTC), True),
        ("24/12/2026", datetime(2026, 12, 23, 18, 30, tzinfo=UTC), False),
        ("2026-12-24 15:00", datetime(2026, 12, 24, 9, 30, tzinfo=UTC), True),
        ("2026-12-24T15:00:00+05:30", datetime(2026, 12, 24, 9, 30, tzinfo=UTC), True),
    ],
)
def test_parse_datetime_reads_indian_time(text: str, expected_utc: datetime, has_time: bool) -> None:
    value, timed = importer.parse_datetime(text)
    assert value is not None
    assert value.astimezone(UTC) == expected_utc
    assert timed is has_time


def test_parse_datetime_rejects_nonsense() -> None:
    with pytest.raises(ValueError, match="isn't a date"):
        importer.parse_datetime("next Tuesday")


def test_days_and_yes_no() -> None:
    assert importer.parse_days("180") == 180
    assert importer.parse_days("12 months") == 360
    assert importer.parse_days("2 years") == 730
    assert importer.parse_bool("Yes") is True
    assert importer.parse_bool("no") is False
    with pytest.raises(ValueError):
        importer.parse_bool("maybe")


def test_states_and_domains() -> None:
    assert importer.match_state("Orissa") == "OD"
    assert importer.match_state("maharashtra") == "MH"
    assert importer.match_state("NCT of Delhi") == "DL"
    assert importer.match_state("J&K") == "JK"
    assert importer.match_state("Atlantis") is None
    assert importer.match_domain("Roads & Highways") == "roads-highways"
    assert importer.match_domain("renewable-energy") == "renewable-energy"
    assert importer.match_domain("Solar Rooftop") == "renewable-energy"  # a category names its domain
    assert importer.infer_domain("Supply and installation of solar street lights") == "renewable-energy"
    assert importer.infer_domain("Construction of CC road in Ward 12") == "roads-highways"
    assert importer.infer_domain("Hiring of a consultant for DPR") == "consultancy"


def test_cppp_headers_map_and_unknown_columns_are_reported() -> None:
    headers = [
        "Sl.No",
        "Tender Reference Number",
        "Tender Title",
        "Organisation Chain",
        "Bid Submission End Date",
        "Tender Value in ₹",
        "EMD Amount in ₹",
        "State",
    ]
    columns, ignored = importer.map_columns(headers)
    assert columns["reference_no"] == 1
    assert columns["title"] == 2
    assert columns["buyer"] == 3
    assert columns["bid_submission_end"] == 4
    assert columns["estimated_value"] == 5
    assert columns["emd_amount"] == 6
    assert columns["state"] == 7
    assert ignored == ["Sl.No"]


def test_read_csv_detects_semicolons_and_keeps_row_numbers() -> None:
    text = "reference_no;title;state\n\nA/1;Road; with a comma, inside;MH\nA/2;Bridge;KA\n"
    headers, rows = importer.read_csv(text)
    assert headers == ["reference_no", "title", "state"]
    assert [n for n, _ in rows] == [3, 4]  # the blank line keeps its row number
    assert rows[0][1][1] == "Road"  # a semicolon in the title splits it: that's what the file says


def test_read_csv_limits() -> None:
    with pytest.raises(importer.FileProblem) as empty:
        importer.read_csv("reference_no,title\n")
    assert empty.value.message.startswith("The file has a header row")
    big = "reference_no,title\n" + "".join(f"R/{i},T\n" for i in range(importer.MAX_ROWS + 1))
    with pytest.raises(importer.FileProblem) as many:
        importer.read_csv(big)
    assert many.value.code == "too_many_rows"
    with pytest.raises(importer.FileProblem) as binary:
        importer.decode(b"\x00\x01\x02")
    assert binary.value.status == 415


def _row(values: dict[str, str], mode: str = "listing") -> importer.ParsedRow:
    headers = list(values)
    columns, _ = importer.map_columns(headers)
    return importer.parse_row(2, list(values.values()), columns, mode=mode, default_portal="CPPP", at=AT)


def test_parse_row_normalises_a_good_listing() -> None:
    end = (AT + timedelta(days=20)).astimezone(importer.IST)
    r = _row(
        {
            "Tender Reference Number": "PWD/2026/17",
            "Tender Title": "Construction of CC road in Ward 12",
            "Organisation Chain": "Public Works Department",
            "State": "Maharashtra",
            "District": "pune",
            "Product Category": "New Roads",
            "Tender Value in ₹": "1.25 Cr",
            "EMD Amount in ₹": "2,50,000",
            "Tender Type": "Open Tender",
            "Tender Category": "Works",
            "Form of Contract": "Item Rate",
            "Bid Submission End Date": end.strftime("%d-%b-%Y %I:%M %p"),
            "Tags": "roads; msme",
        }
    )
    assert r.errors == []
    v = r.values
    assert v["state_code"] == "MH"
    assert v["district"] == "Pune"
    assert v["domain_key"] == "roads-highways"
    assert v["category"] == "New Roads"
    assert v["estimated_value"] == Decimal("12500000.00")
    assert v["emd_amount"] == Decimal("250000.00")
    assert (v["tender_type"], v["procurement_category"], v["form_of_contract"]) == ("open", "works", "item_rate")
    assert v["status"] == "published"
    assert v["source_portal"] == "CPPP"
    assert v["tags"] == ["roads", "msme"]
    assert v["buyer_org_name"] == "Public Works Department"


def test_parse_row_errors_and_warnings() -> None:
    r = _row(
        {
            "reference_no": "X/1",
            "title": "Something",
            "buyer": "Dept",
            "state": "Atlantis",
            "estimated_value": "ten lakh",
            "bid_submission_end": "soon",
            "district": "Nowhere",
            "source_url": "javascript:alert(1)",
        }
    )
    fields = {e["field"] for e in r.errors}
    assert {"state", "estimated_value", "bid_submission_end"} <= fields
    assert {"district", "source_url"} <= {w["field"] for w in r.warnings}
    assert "source_url" not in r.values

    past = _row(
        {
            "reference_no": "X/2",
            "title": "Old",
            "buyer": "Dept",
            "state": "TN",
            "bid_submission_end": "01-01-2026",
        }
    )
    assert past.errors == []
    assert past.values["status"] == "closed"
    assert any("assumed 5:00 PM" in w["message"] for w in past.warnings)

    missing = _row({"reference_no": "X/3", "title": "", "buyer": "", "state": "", "bid_submission_end": ""})
    assert {"title", "buyer", "state", "bid_submission_end"} <= {e["field"] for e in missing.errors}


def test_draft_rows_need_only_reference_and_title() -> None:
    r = _row({"reference_no": "D/1", "title": "Draft only", "published_at": "01-12-2026"}, mode="draft")
    assert r.errors == []
    assert r.values["status"] == "draft"
    assert "published_at" not in r.values


def test_template_parses_cleanly() -> None:
    headers, rows = importer.read_csv(importer.template_csv(AT))
    columns, ignored = importer.map_columns(headers)
    assert ignored == []
    r = importer.parse_row(2, rows[0][1], columns, mode="listing", default_portal=None, at=AT)
    assert r.errors == []
    assert r.values["reference_no"].startswith("SAMPLE/")
    assert r.values["status"] == "published"
