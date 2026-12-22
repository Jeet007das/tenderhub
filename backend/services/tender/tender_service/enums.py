"""Enumerations with human labels (served by GET /api/meta/enums)."""

from __future__ import annotations

from typing import Literal

ProcurementCategory = Literal["goods", "works", "services", "consultancy"]
TenderType = Literal["open", "limited", "single", "global", "eoi", "rfp", "rfq", "reverse_auction"]
FormOfContract = Literal["item_rate", "lump_sum", "percentage", "supply", "service", "turnkey", "epc"]
EvaluationMethod = Literal["l1", "qcbs", "lcs"]
TenderStatus = Literal["draft", "published", "closed", "under_evaluation", "awarded", "cancelled"]
BidStatus = Literal[
    "draft", "submitted", "withdrawn", "technically_qualified", "disqualified", "awarded", "not_awarded"
]
EmdMode = Literal["bg", "dd", "online", "exempt", "declaration"]
EmdType = Literal["fixed", "percentage"]
MiiClass = Literal["none", "class_1", "class_2"]
DocumentKind = Literal["nit", "boq", "drawing", "specification", "corrigendum", "other"]
EligibilityType = Literal["financial", "technical", "legal", "other"]
AlertFrequency = Literal["instant", "daily"]

LABELS: dict[str, dict[str, str]] = {
    "tender_types": {
        "open": "Open tender",
        "limited": "Limited tender",
        "single": "Single tender",
        "global": "Global tender",
        "eoi": "Expression of interest",
        "rfp": "Request for proposal",
        "rfq": "Request for quotation",
        "reverse_auction": "Reverse auction",
    },
    "procurement_categories": {
        "goods": "Goods",
        "works": "Works",
        "services": "Services",
        "consultancy": "Consultancy",
    },
    "forms_of_contract": {
        "item_rate": "Item rate",
        "lump_sum": "Lump sum",
        "percentage": "Percentage rate",
        "supply": "Supply",
        "service": "Service contract",
        "turnkey": "Turnkey",
        "epc": "EPC",
    },
    "evaluation_methods": {
        "l1": "Lowest price (L1)",
        "qcbs": "Quality and cost based (QCBS)",
        "lcs": "Least cost selection (LCS)",
    },
    "tender_statuses": {
        "draft": "Draft",
        "published": "Published",
        "closed": "Closed",
        "under_evaluation": "Under evaluation",
        "awarded": "Awarded",
        "cancelled": "Cancelled",
    },
    "bid_statuses": {
        "draft": "Draft",
        "submitted": "Submitted",
        "withdrawn": "Withdrawn",
        "technically_qualified": "Technically qualified",
        "disqualified": "Disqualified",
        "awarded": "Awarded",
        "not_awarded": "Not awarded",
    },
    "emd_modes": {
        "bg": "Bank guarantee",
        "dd": "Demand draft",
        "online": "Online payment",
        "exempt": "Exempted (MSE / startup)",
        "declaration": "Bid securing declaration",
    },
    "mii_classes": {
        "none": "No requirement",
        "class_1": "Class-I local supplier (≥ 50% local content)",
        "class_2": "Class-II local supplier (> 20% local content)",
    },
    "document_kinds": {
        "nit": "Notice inviting tender",
        "boq": "Bill of quantities",
        "drawing": "Drawing",
        "specification": "Technical specification",
        "corrigendum": "Corrigendum",
        "other": "Other",
    },
}


def label(group: str, value: str | None) -> str:
    if value is None:
        return ""
    return LABELS.get(group, {}).get(value, value.replace("_", " ").title())


# Bid statuses a buyer may ever see (never drafts or withdrawn bids).
BUYER_VISIBLE_BID_STATUSES = ("submitted", "technically_qualified", "disqualified", "awarded", "not_awarded")
ACTIVE_BID_STATUSES = ("submitted", "technically_qualified", "disqualified", "awarded", "not_awarded")
