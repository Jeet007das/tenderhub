"""CSV import of real tenders: read the file, map its columns, and normalise and validate each row.

Pure functions only; routers/imports.py does the database work. Column names are matched loosely (case, spaces
and punctuation are ignored), and the CPPP/GePNIC labels are accepted, so an export from a government portal
can be imported after at most light editing. Values written the Indian way are understood: "₹1,25,00,000",
"1.25 Cr", "50 Lakh", "24-Dec-2026 03:00 PM", "Orissa", "Yes".
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo

from tenderhub_common.reference import DOMAIN_BY_KEY, DOMAINS, STATE_BY_CODE, STATES

IST = ZoneInfo("Asia/Kolkata")
MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 2000

# Canonical field → accepted column names (compared after normalising: lower case, letters and digits only).
# The first alias that is present wins, so put the most specific names first.
COLUMNS: dict[str, tuple[str, ...]] = {
    "reference_no": (
        "reference_no",
        "Tender Reference Number",
        "Tender Ref No",
        "Reference Number",
        "Reference",
        "Ref No",
        "NIT No",
        "Tender No",
        "Tender Number",
        "Bid Number",
        "Bid No",
        "Tender ID",
    ),
    "title": ("title", "Tender Title", "Bid Title", "Name of Work", "Work Name", "Subject"),
    "buyer": (
        "buyer",
        "Buyer Name",
        "Organisation Chain",
        "Organization Chain",
        "Organisation Name",
        "Organization Name",
        "Organisation",
        "Organization",
        "Ministry",
        "Department",
    ),
    "department": ("Department Name", "Sub Department", "Division"),
    "state": ("state", "State Name", "State Code", "State/UT", "State"),
    "district": ("district", "District"),
    "city": ("city", "Location", "Place", "City"),
    "pincode": ("pincode", "Pin Code", "PIN", "Postal Code"),
    "domain": ("domain", "Sector", "Domain"),
    "category": ("category", "Product Category", "Work Category", "Category"),
    "procurement_category": ("procurement_category", "Tender Category", "Type of Procurement", "Procurement Type"),
    "tender_type": ("tender_type", "Tender Type", "Type of Tender"),
    "form_of_contract": ("form_of_contract", "Form of Contract", "Contract Type"),
    "estimated_value": (
        "estimated_value",
        "Tender Value in ₹",
        "Tender Value",
        "Estimated Value",
        "Estimated Cost",
        "Value of Work",
        "ECV",
        "Amount Put to Tender",
        "Value",
    ),
    "emd_amount": ("emd_amount", "EMD Amount in ₹", "EMD Amount", "EMD", "Earnest Money Deposit", "Bid Security"),
    "tender_fee": ("tender_fee", "Tender Fee in ₹", "Tender Fee", "Document Fee", "Fee"),
    "emd_exempt_allowed": ("emd_exempt_allowed", "EMD Exemption Allowed", "EMD Exemption", "EMD Exempt"),
    "published_at": ("published_at", "e-Published Date", "Published Date", "Publish Date", "Published On"),
    "bid_submission_start": ("bid_submission_start", "Bid Submission Start Date", "Bid Start Date"),
    "bid_submission_end": (
        "bid_submission_end",
        "Bid Submission End Date",
        "Bid End Date",
        "Closing Date",
        "Last Date of Submission",
        "Last Date",
        "Due Date",
        "End Date",
    ),
    "bid_opening_at": ("bid_opening_at", "Bid Opening Date", "Technical Bid Opening Date", "Opening Date"),
    "prebid_meeting_at": ("prebid_meeting_at", "Pre Bid Meeting Date", "Pre-Bid Meeting", "Prebid Date"),
    "period_of_work_days": ("period_of_work_days", "Period Of Work(Days)", "Period of Work", "Completion Period"),
    "bid_validity_days": ("bid_validity_days", "Bid Validity(Days)", "Bid Validity"),
    "summary": ("summary", "Short Description"),
    "description": ("description", "Work Description", "Scope of Work", "Description", "Details"),
    "inviting_authority_name": ("inviting_authority_name", "Tender Inviting Authority", "Inviting Authority"),
    "inviting_authority_address": ("inviting_authority_address", "Inviting Authority Address", "Address"),
    "contact_name": ("contact_name", "Contact Person", "Contact Name"),
    "contact_email": ("contact_email", "Contact Email", "Email"),
    "contact_phone": ("contact_phone", "Contact Phone", "Phone", "Mobile"),
    "source_url": ("source_url", "Tender URL", "Details URL", "URL", "Link"),
    "source_portal": ("source_portal", "Portal", "Source Portal", "Source", "Website"),
    "tags": ("tags", "Keywords", "Tags"),
}
REQUIRED = {
    "listing": ("reference_no", "title", "buyer", "state", "bid_submission_end"),
    "draft": ("reference_no", "title"),
}

# Template columns, in order, with one sample row (clearly a sample: SAMPLE/ reference). Dates are filled
# in relative to today, so the sample always previews as an open tender.
TEMPLATE_COLUMNS = (
    "reference_no",
    "title",
    "buyer",
    "state",
    "district",
    "city",
    "domain",
    "category",
    "procurement_category",
    "tender_type",
    "form_of_contract",
    "estimated_value",
    "emd_amount",
    "tender_fee",
    "emd_exempt_allowed",
    "published_at",
    "bid_submission_end",
    "bid_opening_at",
    "prebid_meeting_at",
    "period_of_work_days",
    "bid_validity_days",
    "summary",
    "description",
    "inviting_authority_name",
    "contact_email",
    "source_portal",
    "source_url",
    "tags",
)
TEMPLATE_SAMPLE = (
    "SAMPLE/PWD/2026-27/001",
    "Construction of CC road in Ward 12 (sample row: replace me)",
    "Public Works Department, Maharashtra",
    "Maharashtra",
    "Pune",
    "Pune",
    "Roads & Highways",
    "New Roads",
    "Works",
    "Open",
    "Item Rate",
    "1.25 Cr",
    "2,50,000",
    "1180",
    "Yes",
    "{published}",
    "{closes}",
    "{opens}",
    "",
    "180",
    "120",
    "",
    "Construction of cement concrete road with drains.",
    "Executive Engineer, PWD Pune",
    "",
    "CPPP",
    "https://eprocure.gov.in/",
    "roads;msme-friendly",
)

LIMITS = {
    "reference_no": 64,
    "title": 300,
    "buyer": 200,
    "department": 200,
    "city": 100,
    "summary": 600,
    "description": 20_000,
    "inviting_authority_name": 200,
    "inviting_authority_address": 400,
    "contact_name": 120,
    "contact_email": 200,
    "contact_phone": 40,
    "source_url": 500,
    "source_portal": 60,
}

_TENDER_TYPES = {
    "open": "open",
    "opentender": "open",
    "openbid": "open",
    "etender": "open",
    "advertised": "open",
    "limited": "limited",
    "limitedtender": "limited",
    "single": "single",
    "singletender": "single",
    "singlesource": "single",
    "proprietary": "single",
    "global": "global",
    "globaltender": "global",
    "globaltenders": "global",
    "gte": "global",
    "eoi": "eoi",
    "expressionofinterest": "eoi",
    "rfp": "rfp",
    "requestforproposal": "rfp",
    "rfq": "rfq",
    "requestforquotation": "rfq",
    "reverseauction": "reverse_auction",
    "ra": "reverse_auction",
}
_PROCUREMENT = {
    "goods": "goods",
    "good": "goods",
    "supply": "goods",
    "works": "works",
    "work": "works",
    "civilworks": "works",
    "services": "services",
    "service": "services",
    "consultancy": "consultancy",
    "consultancyservices": "consultancy",
    "consulting": "consultancy",
}
_CONTRACT = {
    "itemrate": "item_rate",
    "itemwise": "item_rate",
    "lumpsum": "lump_sum",
    "percentage": "percentage",
    "percentagerate": "percentage",
    "supply": "supply",
    "service": "service",
    "servicecontract": "service",
    "turnkey": "turnkey",
    "epc": "epc",
    "engineeringprocurementandconstruction": "epc",
}
_STATE_ALIASES = {
    "orissa": "OD",
    "pondicherry": "PY",
    "uttaranchal": "UK",
    "nctofdelhi": "DL",
    "delhinct": "DL",
    "newdelhi": "DL",
    "jandk": "JK",
    "jammukashmir": "JK",
    "andamannicobar": "AN",
    "andamanandnicobar": "AN",
    "damananddiu": "DH",
    "dadraandnagarhaveli": "DH",
    "dnhanddd": "DH",
    "telengana": "TG",
    "ts": "TG",
    "uk": "UK",
    "ut": "UK",
}
# Title/category keywords → domain, for rows that don't name a domain. First match wins.
_DOMAIN_KEYWORDS: tuple[tuple[str, str], ...] = (
    (r"\b(solar|wind|renewable|ev charging)", "renewable-energy"),
    (r"\b(road|highway|bridge approach|resurfac|pavement|flyover)", "roads-highways"),
    (r"\b(railway|metro|rail|track|signalling)", "railways"),
    (r"\b(water supply|pipeline|sewer|sewage|stp|drain|borewell|sanitation)", "water-sanitation"),
    (r"\b(substation|transformer|electrical|street ?light|power|electrification|cable)", "electrical-power"),
    (r"\b(software|portal|cloud|server|it |cyber|e-?governance|data ?cent)", "it-software"),
    (r"\b(cctv|wi-?fi|network|optical fib|telecom|lan)", "telecom"),
    (r"\b(hospital|medical|medicine|drug|diagnostic|health)", "healthcare"),
    (r"\b(school|classroom|training|education|college)", "education"),
    (r"\b(vehicle|bus|fleet|logistic|transport)", "transport"),
    (r"\b(security guard|security service|uniform|surveillance)", "defence-security"),
    (r"\b(irrigation|canal|seed|fertili[sz]er|agri|farm|cold storage)", "agriculture"),
    (r"\b(waste|afforest|plantation|pollution)", "environment"),
    (r"\b(housekeeping|manpower|catering|amc|annual maintenance)", "facility-management"),
    (r"\b(consultan|dpr|project management|audit)", "consultancy"),
    (r"\b(smart city|parking|command and control|beautification)", "smart-city"),
    (r"\b(mining|mineral|excavation)", "mining-minerals"),
    (r"\b(gas|petroleum|refinery|oil)", "oil-gas"),
    (r"\b(housing|quarters|township)", "housing"),
    (r"\b(stationery|printing|furniture|toner)", "office-supplies"),
    (r"\b(heritage|tourism|festival|exhibition|event)", "tourism-culture"),
    (r"\b(building|construction|civil|repair|renovation)", "civil-works"),
)
_DATE_FORMATS = (
    "%d-%b-%Y %I:%M %p",
    "%d-%b-%Y %H:%M",
    "%d-%b-%Y",
    "%d %b %Y %I:%M %p",
    "%d %b %Y %H:%M",
    "%d %b %Y",
    "%d-%m-%Y %I:%M %p",
    "%d-%m-%Y %H:%M",
    "%d-%m-%Y",
    "%d/%m/%Y %I:%M %p",
    "%d/%m/%Y %H:%M",
    "%d/%m/%Y",
    "%d.%m.%Y %H:%M",
    "%d.%m.%Y",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%d",
    "%d-%B-%Y",
    "%d %B %Y",
)
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def norm(text: str) -> str:
    """Compare-friendly form: lower case, '&' as 'and', letters and digits only."""
    return re.sub(r"[^a-z0-9]", "", text.lower().replace("&", "and").replace("₹", ""))


_ALIAS_TO_FIELD: list[tuple[str, str]] = [(norm(a), f) for f, aliases in COLUMNS.items() for a in aliases]
_STATE_BY_NAME = {norm(s.name): s.code for s in STATES} | {norm(s.code): s.code for s in STATES} | _STATE_ALIASES
_DOMAIN_BY_NAME = {norm(d.name): d.key for d in DOMAINS} | {norm(d.key): d.key for d in DOMAINS}
_DOMAIN_BY_CATEGORY = {norm(c): d.key for d in DOMAINS for c in d.categories}


class FileProblem(Exception):
    """The file as a whole can't be imported (encoding, size, missing columns)."""

    def __init__(self, status: int, code: str, message: str, details: list[dict[str, str]] | None = None) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


@dataclass
class ParsedRow:
    row: int
    values: dict[str, Any] = field(default_factory=dict)
    errors: list[dict[str, str]] = field(default_factory=list)
    warnings: list[dict[str, str]] = field(default_factory=list)

    def error(self, field_name: str, message: str) -> None:
        self.errors.append({"field": field_name, "message": message})

    def warn(self, field_name: str, message: str) -> None:
        self.warnings.append({"field": field_name, "message": message})


# ---------- the file ----------


def decode(raw: bytes) -> str:
    if b"\x00" in raw[:4096]:
        raise FileProblem(415, "unsupported_file_type", "This isn't a CSV file. In Excel, use File → Save As → CSV.")
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise FileProblem(422, "validation_error", "The file's text encoding isn't supported; save it as UTF-8 CSV.")


def map_columns(headers: list[str]) -> tuple[dict[str, int], list[str]]:
    """Return {canonical field: column index} and the headers that matched nothing."""
    normalised = [norm(h) for h in headers]
    mapping: dict[str, int] = {}
    for alias, canonical in _ALIAS_TO_FIELD:
        if canonical in mapping:
            continue
        for index, header in enumerate(normalised):
            if header and header == alias and index not in mapping.values():
                mapping[canonical] = index
                break
    ignored = [h for i, h in enumerate(headers) if i not in mapping.values() and h.strip()]
    return mapping, ignored


def read_csv(text: str) -> tuple[list[str], list[tuple[int, list[str]]]]:
    """Headers, then (spreadsheet row number, cells) for each non-blank row. The header is row 1."""
    # The header row decides the delimiter: titles often contain ; or , but column names rarely do.
    header_line = text.lstrip("\r\n").split("\n", 1)[0]
    delimiter = max(",;\t|", key=header_line.count)
    if header_line.count(delimiter) == 0:
        delimiter = ","
    try:
        reader = csv.reader(io.StringIO(text), delimiter=delimiter)
        records = [(n, r) for n, r in enumerate(reader, 1) if any(c.strip() for c in r)]
    except csv.Error as exc:
        raise FileProblem(422, "validation_error", f"The CSV couldn't be read: {exc}.") from exc
    if not records:
        raise FileProblem(422, "validation_error", "The file is empty.")
    (_, headers), data = records[0], records[1:]
    if not data:
        raise FileProblem(422, "validation_error", "The file has a header row but no tenders.")
    if len(data) > MAX_ROWS:
        raise FileProblem(
            422, "too_many_rows", f"The file has {len(data):,} rows; import at most {MAX_ROWS:,} at a time."
        )
    return [h.strip() for h in headers], data


# ---------- values ----------


def parse_money(text: str) -> Decimal | None:
    raw = text.strip().lower()
    if raw in {"", "na", "n/a", "nil", "-", "--", "none", "not applicable", "refer document", "as per document"}:
        return None
    multiplier = Decimal(1)
    for pattern, factor in ((r"(crores?|cr\.?)$", "10000000"), (r"(lakhs?|lacs?|l)$", "100000"), (r"k$", "1000")):
        if re.search(pattern, raw):
            raw = re.sub(pattern, "", raw).strip()
            multiplier = Decimal(factor)
            break
    raw = re.sub(r"(₹|rs\.?|inr|/-)", "", raw).replace(",", "").strip()
    try:
        value = Decimal(raw) * multiplier
    except InvalidOperation as exc:
        raise ValueError(f"“{text.strip()}” isn't an amount") from exc
    if value < 0:
        raise ValueError("Amounts can't be negative")
    return value.quantize(Decimal("0.01"))


def parse_bool(text: str) -> bool | None:
    raw = norm(text)
    if raw in {"", "na"}:
        return None
    if raw in {"yes", "y", "true", "1", "allowed", "exempted", "exempt"}:
        return True
    if raw in {"no", "n", "false", "0", "notallowed", "notexempted"}:
        return False
    raise ValueError(f"“{text.strip()}” isn't yes or no")


def parse_days(text: str) -> int | None:
    raw = text.strip().lower()
    if not raw or raw in {"na", "-"}:
        return None
    match = re.match(r"^(\d+(?:\.\d+)?)\s*(day|days|month|months|year|years|yr|yrs)?\b", raw)
    if not match:
        raise ValueError(f"“{text.strip()}” isn't a number of days")
    number = float(match.group(1))
    unit = match.group(2) or "days"
    days = number * (30 if unit.startswith("month") else 365 if unit.startswith(("year", "yr")) else 1)
    return round(days)


def parse_datetime(text: str) -> tuple[datetime | None, bool]:
    """Parse a date/time; naive values are Indian time. Returns (value, had_time)."""
    raw = re.sub(r"\s+", " ", text.strip())
    if not raw or raw.lower() in {"na", "-", "nil"}:
        return None, True
    try:
        value = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        has_time = "T" in raw or " " in raw
        return (value if value.tzinfo else value.replace(tzinfo=IST)), has_time
    except ValueError:
        pass
    for fmt in _DATE_FORMATS:
        try:
            value = datetime.strptime(raw.upper() if "%p" in fmt else raw, fmt)
        except ValueError:
            continue
        has_time = "%H" in fmt or "%I" in fmt
        return value.replace(tzinfo=IST), has_time
    raise ValueError(f"“{raw}” isn't a date we recognise (try 24-Dec-2026 03:00 PM or 2026-12-24 15:00)")


def match_state(text: str) -> str | None:
    return _STATE_BY_NAME.get(norm(text)) if text.strip() else None


def match_domain(text: str) -> str | None:
    key = norm(text)
    return _DOMAIN_BY_NAME.get(key) or _DOMAIN_BY_CATEGORY.get(key)


def infer_domain(*texts: str | None) -> str | None:
    haystack = " ".join(t for t in texts if t).lower()
    for pattern, key in _DOMAIN_KEYWORDS:
        if re.search(pattern, haystack):
            return key
    return None


def _choice(text: str, table: dict[str, str]) -> str | None:
    return table.get(norm(text)) if text.strip() else None


# ---------- a row ----------


def parse_row(
    number: int, cells: list[str], columns: dict[str, int], *, mode: str, default_portal: str | None, at: datetime
) -> ParsedRow:
    r = ParsedRow(row=number)
    raw = {f: (cells[i].strip() if i < len(cells) else "") for f, i in columns.items()}
    v = r.values

    for name in REQUIRED[mode]:
        if not raw.get(name):
            r.error(name, "Required.")

    for name, limit in LIMITS.items():
        text = raw.get(name, "")
        if len(text) > limit:
            raw[name] = text[:limit]
            r.warn(name, f"Shortened to {limit} characters.")
    for name in (
        "reference_no",
        "title",
        "department",
        "city",
        "summary",
        "description",
        "inviting_authority_name",
        "inviting_authority_address",
        "contact_name",
        "contact_phone",
    ):
        if raw.get(name):
            v[name] = raw[name]
    if raw.get("reference_no") and not re.match(r"^[\w\-/.() &:#]+$", raw["reference_no"]):
        r.error("reference_no", "Use letters, digits and - / . ( ) only.")
    if mode == "listing" and raw.get("buyer"):
        v["buyer_org_name"] = raw["buyer"]

    # Location
    if raw.get("state"):
        code = match_state(raw["state"])
        if code is None:
            r.error("state", f"“{raw['state']}” isn't an Indian state or union territory.")
        else:
            v["state_code"] = code
    if raw.get("district"):
        state = STATE_BY_CODE.get(v.get("state_code") or "")
        known = {norm(d): d for d in state.districts} if state else {}
        if norm(raw["district"]) in known:
            v["district"] = known[norm(raw["district"])]
        else:
            v.setdefault("city", raw["district"][:100])
            r.warn("district", f"“{raw['district']}” isn't in our district list; kept as the city.")
    if raw.get("pincode"):
        if re.fullmatch(r"\d{6}", raw["pincode"]):
            v["pincode"] = raw["pincode"]
        else:
            r.warn("pincode", "Not a 6-digit PIN code; left out.")

    # Domain and category
    domain_key = match_domain(raw["domain"]) if raw.get("domain") else None
    if raw.get("domain") and domain_key is None:
        r.warn("domain", f"“{raw['domain']}” isn't one of our 22 domains; guessed from the title instead.")
    category_text = raw.get("category", "")
    if domain_key is None and category_text:
        domain_key = _DOMAIN_BY_CATEGORY.get(norm(category_text))
    if domain_key is None:
        domain_key = infer_domain(raw.get("title"), category_text, raw.get("description"))
        if domain_key is None:
            r.warn("domain", "Couldn't work out the domain; the tender won't appear under a domain filter.")
    if domain_key:
        v["domain_key"] = domain_key
    if category_text:
        categories = {norm(c): c for c in DOMAIN_BY_KEY[domain_key].categories} if domain_key else {}
        if norm(category_text) in categories:
            v["category"] = categories[norm(category_text)]
        else:
            v.setdefault("extra_tags", []).append(category_text[:40])
            r.warn("category", f"“{category_text}” isn't a category of this domain; kept as a tag.")

    for name, table in (
        ("procurement_category", _PROCUREMENT),
        ("tender_type", _TENDER_TYPES),
        ("form_of_contract", _CONTRACT),
    ):
        if raw.get(name):
            value = _choice(raw[name], table)
            if value is None:
                r.warn(name, f"“{raw[name]}” wasn't recognised; left blank.")
            else:
                v[name] = value

    # Money, yes/no and day counts
    for name in ("estimated_value", "emd_amount", "tender_fee"):
        if raw.get(name):
            try:
                amount = parse_money(raw[name])
            except ValueError as exc:
                r.error(name, str(exc) + ".")
                continue
            if amount is not None:
                v[name] = amount
    if raw.get("emd_exempt_allowed"):
        try:
            flag = parse_bool(raw["emd_exempt_allowed"])
            if flag is not None:
                v["emd_exempt_allowed"] = flag
        except ValueError as exc:
            r.error("emd_exempt_allowed", str(exc) + ".")
    for name in ("period_of_work_days", "bid_validity_days"):
        if raw.get(name):
            try:
                days = parse_days(raw[name])
                if days is not None and 0 < days <= 7300:
                    v[name] = days
                elif days is not None:
                    r.warn(name, "Out of range; left out.")
            except ValueError as exc:
                r.warn(name, str(exc) + "; left out.")
    if "estimated_value" in v and "emd_amount" in v and v["estimated_value"] and v["emd_amount"] > v["estimated_value"]:
        r.error("emd_amount", "EMD is larger than the estimated value.")

    # Dates
    for name in ("published_at", "bid_submission_start", "bid_submission_end", "bid_opening_at", "prebid_meeting_at"):
        if not raw.get(name):
            continue
        try:
            stamp, has_time = parse_datetime(raw[name])
        except ValueError as exc:
            r.error(name, str(exc) + ".")
            continue
        if stamp is None:
            continue
        if not has_time and name == "bid_submission_end":
            stamp = datetime.combine(stamp.date(), time(17, 0), IST)
            r.warn(name, "No time given; assumed 5:00 PM IST.")
        v[name] = stamp.astimezone(UTC)
    end = v.get("bid_submission_end")
    if end is not None:
        if v.get("published_at") and v["published_at"] > end:
            r.error("published_at", "Published after the closing date.")
        if v.get("bid_opening_at") and v["bid_opening_at"] < end:
            r.warn("bid_opening_at", "Opens before bids close.")
        if end > at + timedelta(days=730):
            r.error("bid_submission_end", "Closes more than two years from now; check the date.")
        if end.date() < date(2000, 1, 1):
            r.error("bid_submission_end", "Check the date.")
    if mode == "draft":
        v.pop("published_at", None)  # a draft isn't published yet

    # Contacts and source
    if raw.get("contact_email"):
        if _EMAIL.match(raw["contact_email"]):
            v["contact_email"] = raw["contact_email"]
        else:
            r.warn("contact_email", "Not an email address; left out.")
    if raw.get("source_url"):
        if re.match(r"^https?://\S+$", raw["source_url"], re.IGNORECASE):
            v["source_url"] = raw["source_url"]
        else:
            r.warn("source_url", "Links must start with http:// or https://; left out.")
    portal = raw.get("source_portal") or default_portal
    if portal:
        v["source_portal"] = portal[:60]
    tags = [t.strip()[:40] for t in re.split(r"[;,|]", raw.get("tags", "")) if t.strip()]
    v["tags"] = list(dict.fromkeys([*tags, *v.pop("extra_tags", [])]))[:20]

    if "summary" not in v and v.get("description"):
        text = v["description"]
        v["summary"] = text if len(text) <= 280 else text[:277].rsplit(" ", 1)[0] + "…"

    # Resulting status
    if mode == "draft":
        v["status"] = "draft"
    elif end is not None:
        v["status"] = "published" if end > at else "closed"
        if end <= at:
            r.warn("bid_submission_end", "The closing date has passed; imported as closed.")
    return r


def template_csv(at: datetime | None = None) -> str:
    today = (at or datetime.now(UTC)).astimezone(IST).date()
    stamps = {
        "{published}": f"{today:%d-%b-%Y} 10:00 AM",
        "{closes}": f"{today + timedelta(days=25):%d-%b-%Y} 03:00 PM",
        "{opens}": f"{today + timedelta(days=26):%d-%b-%Y} 11:00 AM",
    }
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(TEMPLATE_COLUMNS)
    writer.writerow([stamps.get(cell, cell) for cell in TEMPLATE_SAMPLE])
    return out.getvalue()
