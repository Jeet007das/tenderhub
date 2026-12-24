"""Built-in MCP tools. Each calls the tender service with the caller's own token, so RBAC applies."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from tenderhub_common.errors import AppError
from tenderhub_common.http import ServiceClient

from .auth import McpCaller

Runner = Callable[[ServiceClient, McpCaller, dict[str, Any]], Awaitable[Any]]

_STATUS = ["published", "closed", "under_evaluation", "awarded", "cancelled"]
_STATES = {"type": "array", "items": {"type": "string"}, "description": "State/UT codes, e.g. MH, KA, DL"}
_DOMAINS = {
    "type": "array",
    "items": {"type": "string"},
    "description": "Domain keys, e.g. roads-highways, it-software, healthcare (see list_domains)",
}


@dataclass(frozen=True, slots=True)
class BuiltinTool:
    name: str
    title: str
    description: str
    input_schema: dict[str, Any]
    permission: str | None
    feature: str | None
    read_only: bool
    run: Runner
    # A chart or table of the result, as a TenderHub UI resource spec (tenderhub_common.ui_resources); None = text only.
    ui: Callable[[dict[str, Any], Any], dict[str, Any] | None] | None = None


def _card(t: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": t.get("id"),
        "reference_no": t.get("reference_no"),
        "title": t.get("title"),
        "buyer": t.get("buyer_org_name"),
        "state": t.get("state_name") or t.get("state_code"),
        "district": t.get("district"),
        "domain": t.get("domain_name") or t.get("domain_key"),
        "category": t.get("category"),
        "estimated_value_inr": t.get("estimated_value"),
        "emd_inr": t.get("emd_amount"),
        "emd_exempt_allowed": t.get("emd_exempt_allowed"),
        "bid_submission_end": t.get("bid_submission_end"),
        "days_left": t.get("days_left"),
        "status": t.get("status"),
        "url": f"/tenders/{t.get('id')}",
    }


def _csv(values: list[str] | None) -> str | None:
    return ",".join(values) if values else None


async def _search(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    params: dict[str, Any] = {
        "q": args.get("query"),
        "states": _csv(args.get("states")),
        "domains": _csv(args.get("domains")),
        "statuses": args.get("status", "published"),
        "min_value": args.get("min_value"),
        "max_value": args.get("max_value"),
        "page_size": args.get("limit", 10),
        "sort": "relevance" if args.get("query") else "deadline",
    }
    if days := args.get("closing_within_days"):
        now = datetime.now(UTC)
        params["closing_from"] = now.isoformat()
        params["closing_to"] = (now + timedelta(days=days)).isoformat()
    data = await client.get(
        "/tenders/search", bearer=caller.bearer, params={k: v for k, v in params.items() if v is not None}
    )
    return {"total": data.get("total", 0), "items": [_card(t) for t in data.get("items", [])]}


async def _resolve_tender_id(client: ServiceClient, caller: McpCaller, ref: str) -> str:
    try:
        return str(UUID(ref))
    except ValueError:
        pass
    data = await client.get(
        "/tenders/search", bearer=caller.bearer, params={"q": ref, "statuses": ",".join(_STATUS), "page_size": 5}
    )
    for item in data.get("items", []):
        if str(item.get("reference_no", "")).lower() == ref.lower():
            return str(item["id"])
    items = data.get("items", [])
    if not items:
        raise AppError(404, "not_found", f"No tender matches '{ref}'.")
    return str(items[0]["id"])


async def _get_tender(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    tender_id = await _resolve_tender_id(client, caller, args["tender"])
    t = await client.get(f"/tenders/{tender_id}", bearer=caller.bearer)
    keep = [
        "id",
        "reference_no",
        "title",
        "status",
        "buyer_org_name",
        "department",
        "state_name",
        "district",
        "city",
        "domain_name",
        "category",
        "procurement_category",
        "tender_type",
        "form_of_contract",
        "covers",
        "evaluation_method",
        "tech_weight",
        "fin_weight",
        "estimated_value",
        "tender_fee",
        "emd_amount",
        "emd_exempt_allowed",
        "performance_security_pct",
        "bid_validity_days",
        "period_of_work_days",
        "mse_preference",
        "mii_class_required",
        "startup_relaxation",
        "min_turnover_cr",
        "min_experience_years",
        "similar_work_value_cr",
        "published_at",
        "bid_submission_start",
        "bid_submission_end",
        "bid_opening_at",
        "prebid_meeting_at",
        "prebid_meeting_place",
        "clarification_end",
        "days_left",
        "contact_name",
        "contact_email",
        "award",
        "counts",
    ]
    out = {k: t.get(k) for k in keep if t.get(k) is not None}
    out["description"] = (t.get("description") or t.get("summary") or "")[:1500]
    out["eligibility"] = [e.get("description") for e in t.get("eligibility") or []][:15]
    out["boq_first_items"] = [
        {k: i.get(k) for k in ("description", "unit", "quantity", "estimated_rate")} for i in (t.get("boq") or [])[:10]
    ]
    corrigenda = t.get("corrigenda") or []
    out["corrigenda_count"] = len(corrigenda)
    if corrigenda:
        out["latest_corrigendum"] = corrigenda[-1].get("summary")
    out["url"] = f"/tenders/{t.get('id')}"
    return out


_METRIC_PATHS = {
    "state": "/metrics/by-state",
    "domain": "/metrics/by-domain",
    "status": "/metrics/status",
    "month": "/metrics/timeline",
}


async def _metrics(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    params = {"states": _csv(args.get("states")), "domains": _csv(args.get("domains"))}
    data = await client.get(
        _METRIC_PATHS[args["group_by"]], bearer=caller.bearer, params={k: v for k, v in params.items() if v}
    )
    rows = data if isinstance(data, list) else data.get("items", [])
    for row in rows:
        for drop in ("tile_x", "tile_y", "icon"):
            row.pop(drop, None)
    return {"group_by": args["group_by"], "rows": rows}


_STATUS_LABELS = {"under_evaluation": "Under evaluation"}


def _metrics_ui(args: dict[str, Any], result: Any) -> dict[str, Any] | None:
    """tender_metrics as a chart: states and domains as ranked bars, status as a donut, months as lines."""
    rows = result.get("rows") if isinstance(result, dict) else None
    if not rows:
        return None
    group = args.get("group_by")
    if group in ("state", "domain"):
        name = "state_name" if group == "state" else "domain_name"
        top = sorted(rows, key=lambda r: -(r.get("count") or 0))[:15]
        return {
            "kind": "chart",
            "type": "hbar",
            "title": f"Tenders by {group}",
            "subtitle": "Top 15 by number of tenders" if len(rows) > 15 else None,
            "x": {"key": "name", "label": group.title()},
            "series": [
                {"key": "count", "label": "All tenders", "unit": "count"},
                {"key": "active", "label": "Open now", "unit": "count"},
            ],
            "rows": [{"name": r.get(name), "count": r.get("count"), "active": r.get("active")} for r in top],
            "link": "/analytics",
            "source": "tender_metrics",
        }
    if group == "status":
        return {
            "kind": "chart",
            "type": "donut",
            "title": "Tenders by status",
            "x": {"key": "status", "label": "Status"},
            "series": [{"key": "count", "label": "Tenders", "unit": "count"}],
            "rows": [
                {
                    "status": _STATUS_LABELS.get(r.get("status"), str(r.get("status")).replace("_", " ").capitalize()),
                    "count": r.get("count"),
                }
                for r in rows
            ],
            "link": "/analytics",
            "source": "tender_metrics",
        }
    if group == "month":
        return {
            "kind": "chart",
            "type": "line",
            "title": "Tenders published and awarded by month",
            "x": {"key": "month", "label": "Month"},
            "series": [
                {"key": "published", "label": "Published", "unit": "count"},
                {"key": "awarded", "label": "Awarded", "unit": "count"},
            ],
            "rows": [
                {"month": r.get("month"), "published": r.get("published"), "awarded": r.get("awarded")} for r in rows
            ],
            "link": "/analytics",
            "source": "tender_metrics",
        }
    return None


async def _closing_soon(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    days = args.get("days", 7)
    return await _search(
        client,
        caller,
        {
            "states": args.get("states"),
            "domains": args.get("domains"),
            "closing_within_days": days,
            "limit": args.get("limit", 10),
        },
    )


async def _list_states(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    data = await client.get("/meta/states", bearer=caller.bearer)
    return [{k: s.get(k) for k in ("code", "name", "kind", "region", "capital")} for s in data]


async def _list_domains(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    data = await client.get("/meta/domains", bearer=caller.bearer)
    return [{k: d.get(k) for k in ("key", "name", "categories")} for d in data]


async def _my_bids(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    params = {"status": args.get("status"), "page_size": 25}
    data = await client.get("/bids/mine", bearer=caller.bearer, params={k: v for k, v in params.items() if v})
    keep = ("id", "tender_id", "tender_reference_no", "tender_title", "status", "total_amount", "submitted_at", "rank")
    return {"total": data.get("total", 0), "items": [{k: b.get(k) for k in keep} for b in data.get("items", [])]}


async def _market(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    params = {"domain": args.get("domain"), "state": args.get("state")}
    return await client.get("/metrics/market", bearer=caller.bearer, params={k: v for k, v in params.items() if v})


async def _clarifications(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    tender_id = await _resolve_tender_id(client, caller, args["tender_id"])
    data = await client.get(f"/tenders/{tender_id}/clarifications", bearer=caller.bearer)
    keep = ("question", "answer", "asked_at", "answered_at", "is_public")
    return [{k: c.get(k) for k in keep} for c in data][:30]


async def _watch(client: ServiceClient, caller: McpCaller, args: dict[str, Any]) -> Any:
    tender_id = await _resolve_tender_id(client, caller, args["tender_id"])
    return await client.post(f"/tenders/{tender_id}/watch", bearer=caller.bearer)


def _schema(properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or []}


BUILTIN_TOOLS: tuple[BuiltinTool, ...] = (
    BuiltinTool(
        "search_tenders",
        "Search tenders",
        "Search Indian public tenders by keywords or reference number, with filters for state, domain, status, "
        "value (INR) and closing window. Returns up to `limit` tenders with key facts and links.",
        _schema(
            {
                "query": {"type": "string", "maxLength": 200, "description": "Keywords or a tender reference"},
                "states": _STATES,
                "domains": _DOMAINS,
                "status": {"type": "string", "enum": _STATUS, "description": "Default: published (open)"},
                "min_value": {"type": "number", "minimum": 0, "description": "Minimum estimated value in INR"},
                "max_value": {"type": "number", "minimum": 0, "description": "Maximum estimated value in INR"},
                "closing_within_days": {"type": "integer", "minimum": 1, "maximum": 365},
                "limit": {"type": "integer", "minimum": 1, "maximum": 25},
            }
        ),
        "tender.view",
        None,
        True,
        _search,
    ),
    BuiltinTool(
        "get_tender",
        "Get tender details",
        "Full details of one tender (dates, EMD, eligibility, BOQ, evaluation, corrigenda, award) by id or "
        "reference number.",
        _schema({"tender": {"type": "string", "maxLength": 120, "description": "Tender id or reference"}}, ["tender"]),
        "tender.view",
        None,
        True,
        _get_tender,
    ),
    BuiltinTool(
        "tender_metrics",
        "Tender metrics",
        "Counts and values of tenders grouped by state, domain, status or month.",
        _schema(
            {
                "group_by": {"type": "string", "enum": ["state", "domain", "status", "month"]},
                "states": _STATES,
                "domains": _DOMAINS,
            },
            ["group_by"],
        ),
        "dashboard.view",
        None,
        True,
        _metrics,
        _metrics_ui,
    ),
    BuiltinTool(
        "closing_soon",
        "Tenders closing soon",
        "Open tenders whose bid submission closes within the next N days.",
        _schema(
            {
                "days": {"type": "integer", "minimum": 1, "maximum": 90},
                "states": _STATES,
                "domains": _DOMAINS,
                "limit": {"type": "integer", "minimum": 1, "maximum": 25},
            }
        ),
        "tender.view",
        None,
        True,
        _closing_soon,
    ),
    BuiltinTool(
        "list_states",
        "List states",
        "Indian states and union territories with their codes and regions.",
        _schema({}),
        "tender.view",
        None,
        True,
        _list_states,
    ),
    BuiltinTool(
        "list_domains",
        "List domains",
        "Tender domains (sectors) with their keys and sub-categories.",
        _schema({}),
        "tender.view",
        None,
        True,
        _list_domains,
    ),
    BuiltinTool(
        "my_bids",
        "My bids",
        "Bids of the caller's organisation, optionally filtered by status.",
        _schema(
            {
                "status": {
                    "type": "string",
                    "enum": [
                        "draft",
                        "submitted",
                        "withdrawn",
                        "technically_qualified",
                        "disqualified",
                        "awarded",
                        "not_awarded",
                    ],
                }
            }
        ),
        "bid.view_own",
        "bidding",
        True,
        _my_bids,
    ),
    BuiltinTool(
        "market_insights",
        "Market insights",
        "Award statistics: average discount to estimate, bids per tender, top winners and recent awards.",
        _schema(
            {
                "domain": {"type": "string", "maxLength": 40, "description": "Domain key"},
                "state": {"type": "string", "maxLength": 4, "description": "State code"},
            }
        ),
        "analytics.market",
        "market_intel",
        True,
        _market,
    ),
    BuiltinTool(
        "tender_clarifications",
        "Tender clarifications",
        "Pre-bid questions and answers visible to the caller for one tender.",
        _schema({"tender_id": {"type": "string", "maxLength": 120}}, ["tender_id"]),
        "tender.view",
        "clarifications",
        True,
        _clarifications,
    ),
    BuiltinTool(
        "add_to_watchlist",
        "Add to watchlist",
        "Bookmark a tender for the caller so they get deadline reminders.",
        _schema({"tender_id": {"type": "string", "maxLength": 120}}, ["tender_id"]),
        "tender.view",
        "watchlist",
        False,
        _watch,
    ),
)
BUILTIN_BY_NAME = {t.name: t for t in BUILTIN_TOOLS}
