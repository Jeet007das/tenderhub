"""Business rules: applying edits, GFR 2017 publish checks, corrigenda, bid validation and ranking."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from tenderhub_common.errors import AppError
from tenderhub_common.reference import DOMAIN_BY_KEY, STATE_BY_CODE

from . import schemas
from .models import Bid, BoqItem, Tender, TenderDocument
from .views import now

MONEY_FIELDS = {
    "estimated_value",
    "tender_fee",
    "emd_amount",
    "emd_percentage",
    "performance_security_pct",
    "min_turnover_cr",
    "similar_work_value_cr",
}
FIELD_LABELS = {
    "bid_submission_end": "Bid submission end",
    "bid_opening_at": "Bid opening",
    "prebid_meeting_at": "Pre-bid meeting",
    "estimated_value": "Estimated value",
    "emd_amount": "EMD amount",
    "description": "Description",
    "eligibility": "Eligibility criteria",
    "period_of_work_days": "Period of work (days)",
    "documents": "Documents",
}
# Minimum days between publishing and the bid deadline (GFR 2017 rule 161; global tenders 4 weeks).
MIN_BID_DAYS = {"open": 21, "limited": 21, "global": 28}
DEFAULT_MIN_BID_DAYS = 7
REQUIRED_TO_PUBLISH = {
    "title": "Title",
    "description": "Description",
    "state_code": "State",
    "district": "District",
    "domain_key": "Domain",
    "category": "Category",
    "procurement_category": "Tender category",
    "tender_type": "Tender type",
    "form_of_contract": "Form of contract",
    "estimated_value": "Estimated value",
    "bid_submission_end": "Bid submission end",
    "bid_opening_at": "Bid opening date",
    "bid_validity_days": "Bid validity",
    "contact_email": "Contact email",
}


def money(value: float | None) -> Decimal | None:
    return None if value is None else Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def issue(field: str, message: str) -> dict[str, str]:
    return {"field": field, "message": message}


def validate_reference(data: dict[str, Any]) -> None:
    problems = []
    if data.get("state_code") and data["state_code"] not in STATE_BY_CODE:
        problems.append(issue("state_code", "Unknown state code."))
    state = STATE_BY_CODE.get(data.get("state_code") or "")
    if state is not None and data.get("district") and data["district"] not in state.districts:
        problems.append(issue("district", "District doesn't belong to the chosen state."))
    if data.get("domain_key") and data["domain_key"] not in DOMAIN_BY_KEY:
        problems.append(issue("domain_key", "Unknown domain."))
    domain = DOMAIN_BY_KEY.get(data.get("domain_key") or "")
    if domain is not None and data.get("category") and data["category"] not in domain.categories:
        problems.append(issue("category", "Category doesn't belong to the chosen domain."))
    if problems:
        raise AppError(422, "validation_error", "Some fields are invalid.", problems)


# Text columns that can't be NULL: a field the form leaves empty arrives as null and is stored as "".
EMPTY_WHEN_CLEARED = frozenset({"summary", "description"})
# Every other NOT NULL column keeps its stored value when null arrives (the form never means "erase" there).
NOT_NULL = frozenset(c.name for c in Tender.__table__.columns if not c.nullable)


def apply_input(tender: Tender, payload: schemas.TenderInput) -> list[str]:
    """Copy provided fields onto the tender. Returns the names of fields that changed.

    A null for a NOT NULL column never reaches the database (it used to fail the save with a 500): cleared text
    becomes "", a cleared fee or EMD becomes 0, and anything else keeps its stored value."""
    data = payload.model_dump(exclude_unset=True)
    merged = {
        "state_code": data.get("state_code", tender.state_code),
        "district": data.get("district", tender.district),
        "domain_key": data.get("domain_key", tender.domain_key),
        "category": data.get("category", tender.category),
    }
    validate_reference(merged)
    changed: list[str] = []
    for field, value in data.items():
        if field in {"boq", "documents", "tags", "reference_no"}:
            continue
        if field in MONEY_FIELDS:
            value = money(value)
        if field in {"cover_details", "eligibility"} and value is not None:
            value = [dict(item) for item in value]
        if field in {"tender_fee", "emd_amount"} and value is None:
            value = Decimal(0)
        if value is None and field in EMPTY_WHEN_CLEARED:
            value = ""
        if value is None and field in NOT_NULL:
            continue
        if getattr(tender, field) != value:
            setattr(tender, field, value)
            changed.append(field)
    if "tags" in data:
        tender.set_tags([t.strip()[:40] for t in data["tags"] or [] if t.strip()])
        changed.append("tags")
    if payload.boq is not None:
        tender.boq = [
            BoqItem(
                line_no=line.line_no,
                item_code=line.item_code,
                description=line.description,
                unit=line.unit,
                quantity=Decimal(str(line.quantity)),
                estimated_rate=money(line.estimated_rate) or Decimal(0),
                gst_pct=Decimal(str(line.gst_pct)),
            )
            for line in sorted(payload.boq, key=lambda line: line.line_no)
        ]
        changed.append("boq")
    if payload.documents is not None:
        tender.documents = [
            TenderDocument(document_id=d.document_id, kind=d.kind, title=d.title, filename=d.filename, size=d.size)
            for d in payload.documents
        ]
        changed.append("documents")
    if tender.emd_type == "percentage" and tender.emd_percentage is not None and tender.estimated_value:
        tender.emd_amount = money(float(tender.estimated_value) * float(tender.emd_percentage) / 100) or Decimal(0)
    return changed


def publish_checks(tender: Tender, *, at: datetime | None = None) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    """GFR 2017 checks. Returns (errors, warnings)."""
    at = at or now()
    errors: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    for field, label in REQUIRED_TO_PUBLISH.items():
        value = getattr(tender, field)
        if value is None or (isinstance(value, str) and not value.strip()):
            errors.append(issue(field, f"{label} is required."))
    if tender.estimated_value is not None and tender.estimated_value <= 0:
        errors.append(issue("estimated_value", "Estimated value must be more than zero."))

    end = tender.bid_submission_end
    if end is not None:
        min_days = MIN_BID_DAYS.get(tender.tender_type or "", DEFAULT_MIN_BID_DAYS)
        if end < at + timedelta(days=min_days):
            kind = (tender.tender_type or "this").replace("_", " ")
            errors.append(
                issue(
                    "bid_submission_end",
                    f"Bids must stay open at least {min_days} days for a {kind} tender (GFR 2017).",
                )
            )
        if tender.bid_opening_at is not None and tender.bid_opening_at < end:
            errors.append(issue("bid_opening_at", "Bid opening must be on or after the bid submission end."))
        if tender.prebid_meeting_at is not None and not (at <= tender.prebid_meeting_at < end):
            errors.append(issue("prebid_meeting_at", "The pre-bid meeting must be before the bid submission end."))
        if tender.bid_submission_start is not None and tender.bid_submission_start > end:
            errors.append(issue("bid_submission_start", "Bid submission must start before it ends."))
        if tender.clarification_end is not None and tender.clarification_end > end:
            errors.append(issue("clarification_end", "Clarifications must close before bid submission ends."))

    if tender.evaluation_method == "qcbs":
        tw, fw = tender.tech_weight, tender.fin_weight
        if tw is None or fw is None or tw + fw != 100:
            errors.append(issue("tech_weight", "QCBS technical and financial weights must add up to 100."))
        elif tw > 80:
            errors.append(issue("tech_weight", "QCBS technical weight can't exceed 80 (GFR 2017 rule 192)."))
        if tender.covers < 2:
            errors.append(issue("covers", "QCBS needs at least two covers (technical and financial)."))

    if tender.estimated_value and tender.emd_amount and not tender.bid_securing_declaration:
        pct = float(tender.emd_amount) / float(tender.estimated_value) * 100
        if pct < 2 or pct > 5:
            warnings.append(
                issue("emd_amount", f"EMD is {pct:.1f}% of the estimated value; GFR 2017 expects 2\u20135%.")
            )
    if tender.tender_fee and tender.tender_fee > 0:
        warnings.append(issue("tender_fee", "GFR 2017 says no fee should be charged for downloaded tender documents."))
    if tender.procurement_category in ("works", "goods") and not tender.boq:
        warnings.append(issue("boq", "No bill of quantities: bidders will quote a single lump-sum amount."))
    if not tender.eligibility:
        warnings.append(issue("eligibility", "No eligibility criteria listed."))
    return errors, warnings


def apply_publish_defaults(tender: Tender, at: datetime) -> None:
    tender.published_at = at
    tender.bid_submission_start = tender.bid_submission_start or at
    tender.doc_download_start = tender.doc_download_start or at
    tender.doc_download_end = tender.doc_download_end or tender.bid_submission_end
    tender.clarification_start = tender.clarification_start or at
    if tender.clarification_end is None and tender.bid_submission_end is not None:
        tender.clarification_end = tender.bid_submission_end - timedelta(days=3)
    if not tender.summary:
        tender.summary = (tender.description or tender.title)[:280]


class CorrigendumChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bid_submission_end: datetime | None = None
    bid_opening_at: datetime | None = None
    prebid_meeting_at: datetime | None = None
    estimated_value: float | None = Field(default=None, gt=0)
    emd_amount: float | None = Field(default=None, ge=0)
    description: str | None = Field(default=None, min_length=10, max_length=20_000)
    eligibility: list[schemas.EligibilityItem] | None = None
    period_of_work_days: int | None = Field(default=None, ge=1, le=7300)
    documents: list[schemas.DocumentRef] | None = None


def _display(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, list):
        return [_display(v) for v in value]
    if isinstance(value, uuid.UUID):
        return str(value)
    return value


def apply_corrigendum(tender: Tender, raw: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        parsed = CorrigendumChanges.model_validate(raw)
    except ValidationError as exc:
        details = [{"field": ".".join(str(p) for p in e["loc"]), "message": e["msg"]} for e in exc.errors()]
        raise AppError(422, "validation_error", "Some changes are invalid.", details) from exc
    data = parsed.model_dump(exclude_unset=True, exclude_none=True)
    if not data:
        raise AppError(422, "validation_error", "No changes given.")
    changes: list[dict[str, Any]] = []
    at = now()
    for field, value in data.items():
        if field == "documents":
            old_docs = [d.filename or d.title for d in tender.documents]
            added = [
                TenderDocument(
                    document_id=d["document_id"],
                    kind=d["kind"],
                    title=d["title"],
                    filename=d["filename"],
                    size=d["size"],
                )
                for d in value
            ]
            tender.documents = [*tender.documents, *added]
            changes.append(
                {
                    "field": field,
                    "label": FIELD_LABELS[field],
                    "old": old_docs,
                    "new": [d.filename or d.title for d in tender.documents],
                }
            )
            continue
        old = getattr(tender, field)
        new: Any = money(value) if field in MONEY_FIELDS else value
        if field == "eligibility":
            new = [dict(item) for item in value]
        if _display(old) == _display(new):
            continue
        setattr(tender, field, new)
        changes.append(
            {"field": field, "label": FIELD_LABELS.get(field, field), "old": _display(old), "new": _display(new)}
        )
    if not changes:
        raise AppError(422, "validation_error", "The changes match the current values.")
    end = tender.bid_submission_end
    if "bid_submission_end" in data and end is not None and end <= at:
        raise AppError(422, "validation_error", "The new bid submission end must be in the future.")
    if end is not None and tender.bid_opening_at is not None and tender.bid_opening_at < end:
        raise AppError(422, "validation_error", "Bid opening must be on or after the bid submission end.")
    if "bid_submission_end" in data and tender.doc_download_end is not None and end is not None:
        tender.doc_download_end = max(tender.doc_download_end, end)
    return changes


# ---------- bids ----------


def compute_financial(bid: Bid, tender: Tender, financial: schemas.BidFinancial) -> dict[str, Any]:
    """Recompute amounts from BOQ quantities. GST per BOQ line; total = quoted + GST."""
    if tender.boq:
        boq = {item.line_no: item for item in tender.boq}
        items = []
        quoted = Decimal(0)
        gst = Decimal(0)
        for line in financial.items:
            item = boq.get(line.line_no)
            if item is None:
                raise AppError(422, "validation_error", f"BOQ line {line.line_no} doesn't exist.")
            amount = None
            if line.rate is not None:
                amount = (Decimal(str(line.rate)) * item.quantity).quantize(Decimal("0.01"))
                quoted += amount
                gst += (amount * item.gst_pct / 100).quantize(Decimal("0.01"))
            items.append(
                {"line_no": line.line_no, "rate": line.rate, "amount": float(amount) if amount is not None else None}
            )
        total = quoted + gst
        result = {
            "items": items,
            "quoted_amount": float(quoted),
            "gst_amount": float(gst),
            "total_amount": float(total),
        }
    else:
        quoted = money(financial.quoted_amount) or Decimal(0)
        gst = (quoted * Decimal("0.18")).quantize(Decimal("0.01"))
        total = quoted + gst
        result = {"items": [], "quoted_amount": float(quoted), "gst_amount": float(gst), "total_amount": float(total)}
    bid.quoted_amount = quoted
    bid.total_amount = total
    return result


def submit_checks(bid: Bid, tender: Tender) -> list[dict[str, str]]:
    problems: list[dict[str, str]] = []
    declarations = bid.declarations or {}
    if not declarations.get("accept_terms"):
        problems.append(issue("declarations.accept_terms", "Accept the tender terms and conditions."))
    if not declarations.get("no_blacklisting"):
        problems.append(issue("declarations.no_blacklisting", "Declare that your firm is not blacklisted."))
    if tender.mii_class_required != "none" and declarations.get("mii_class") in (None, "none"):
        problems.append(issue("declarations.mii_class", "This tender needs a Make in India local-content class."))

    emd = bid.emd or {}
    mode = emd.get("mode")
    if tender.emd_amount and tender.emd_amount > 0:
        if mode in ("bg", "dd", "online"):
            if not emd.get("reference"):
                problems.append(issue("emd.reference", "Give the EMD instrument or transaction reference."))
            if float(emd.get("amount") or 0) < float(tender.emd_amount):
                problems.append(issue("emd.amount", f"EMD must be at least ₹{float(tender.emd_amount):,.0f}."))
        elif mode == "exempt":
            if not tender.emd_exempt_allowed:
                problems.append(issue("emd.mode", "This tender doesn't allow EMD exemption."))
            elif not (declarations.get("udyam_number") or emd.get("exemption_reason")):
                problems.append(issue("emd.exemption_reason", "Give your Udyam number or the exemption reason."))
        elif mode == "declaration":
            if not tender.bid_securing_declaration:
                problems.append(issue("emd.mode", "This tender doesn't accept a bid securing declaration."))
        else:
            problems.append(issue("emd.mode", "Choose how you'll provide the EMD."))

    compliance = {c.get("criterion_id"): c for c in (bid.technical or {}).get("compliance", [])}
    for criterion in tender.eligibility or []:
        if criterion.get("mandatory") and not compliance.get(criterion.get("id"), {}).get("complies"):
            problems.append(
                issue(
                    f"technical.compliance.{criterion.get('id')}",
                    f"Confirm compliance: {criterion.get('description', '')[:80]}",
                )
            )
    if not bid.total_amount or bid.total_amount <= 0:
        problems.append(issue("financial", "Quote your price."))
    if tender.boq:
        rates = {i.get("line_no"): i.get("rate") for i in (bid.financial or {}).get("items", [])}
        missing = [item.line_no for item in tender.boq if rates.get(item.line_no) is None]
        if missing:
            problems.append(issue("financial.items", f"Quote a rate for every BOQ line (missing: {missing[:10]})."))
    return problems


def rank_bids(tender: Tender, bids: list[Bid]) -> None:
    """Rank qualified bids after financial opening. L1/LCS by price; QCBS by combined score. Flags MSE preference."""
    qualified = [b for b in bids if b.status == "technically_qualified" and b.total_amount]
    if tender.evaluation_method == "qcbs" and tender.min_tech_score is not None:
        for bid in qualified:
            if bid.tech_score is None or bid.tech_score < tender.min_tech_score:
                bid.status = "disqualified"
                bid.qualified = False
                bid.eval_remarks = (bid.eval_remarks or "") + " Below the minimum technical score."
        qualified = [b for b in qualified if b.status == "technically_qualified"]
    if not qualified:
        return
    lowest = min(float(b.total_amount or 0) for b in qualified)
    for bid in qualified:
        bid.fin_score = Decimal(str(round(lowest / float(bid.total_amount or 1) * 100, 2)))
    if tender.evaluation_method == "qcbs":
        tw = (tender.tech_weight or 70) / 100
        fw = (tender.fin_weight or 30) / 100
        for bid in qualified:
            bid.total_score = Decimal(str(round(tw * float(bid.tech_score or 0) + fw * float(bid.fin_score or 0), 2)))
        ordered = sorted(qualified, key=lambda b: (-float(b.total_score or 0), float(b.total_amount or 0)))
    else:
        for bid in qualified:
            bid.total_score = bid.fin_score
        ordered = sorted(qualified, key=lambda b: float(b.total_amount or 0))
    for position, bid in enumerate(ordered, start=1):
        bid.rank = position
        bid.mse_preference_eligible = bool(
            tender.mse_preference and bid.vendor_msme and position > 1 and float(bid.total_amount or 0) <= lowest * 1.15
        )
