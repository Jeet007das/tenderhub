"""Custom (admin-defined) tools: GET-only calls to allow-listed public routes of our own services."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote

from tenderhub_common.catalog import ALL_PERMISSIONS

from .builtin import BUILTIN_BY_NAME
from .schema_check import SchemaError, check_schema

NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,48}$")
PATH_RE = re.compile(r"^(/(?:[A-Za-z0-9._~-]+|\{[a-z_][a-z0-9_]*\}))+/?$")
PARAM_RE = re.compile(r"\{([a-z_][a-z0-9_]*)\}")

# Public route prefixes a custom tool may call, per service (paths as the service serves them).
ALLOWED_PREFIXES: dict[str, tuple[str, ...]] = {
    "tender": (
        "/tenders",
        "/meta",
        "/metrics",
        "/bids",
        "/watchlist",
        "/saved-searches",
        "/calendar",
        "/recommendations",
        "/clarifications",
    ),
    "identity": ("/me", "/public"),
    "ai": ("/ai/search", "/ai/models", "/ai/kb/stats"),
    "notification": ("/notifications",),
    "document": ("/documents",),
}


class ToolDefinitionError(ValueError):
    pass


def check_definition(data: dict[str, Any]) -> dict[str, Any]:
    """Validate a custom tool definition (create, update or import). Returns the normalised fields."""
    name = str(data.get("name", ""))
    if not NAME_RE.match(name):
        raise ToolDefinitionError("name must match ^[a-z][a-z0-9_]{2,48}$")
    if name in BUILTIN_BY_NAME:
        raise ToolDefinitionError(f"'{name}' is a built-in tool name")
    title = str(data.get("title", "")).strip()
    description = str(data.get("description", "")).strip()
    if not title or len(title) > 120:
        raise ToolDefinitionError("title is required (max 120 characters)")
    if len(description) < 10 or len(description) > 2000:
        raise ToolDefinitionError("description must be 10-2000 characters; agents rely on it")
    method = str(data.get("method", "GET")).upper()
    if method != "GET":
        raise ToolDefinitionError("custom tools are read-only: method must be GET")
    service = str(data.get("service", ""))
    if service not in ALLOWED_PREFIXES:
        raise ToolDefinitionError(f"service must be one of {', '.join(ALLOWED_PREFIXES)}")
    path = str(data.get("path_template", ""))
    if not PATH_RE.match(path) or ".." in path or path.startswith("/internal"):
        raise ToolDefinitionError("path_template must be a plain path like /tenders/{tender_id}")
    bare = path.rstrip("/")
    if not any(bare == p or bare.startswith(p + "/") for p in ALLOWED_PREFIXES[service]):
        allowed = ", ".join(ALLOWED_PREFIXES[service])
        raise ToolDefinitionError(f"path_template must start with one of: {allowed}")
    try:
        schema = check_schema(data.get("input_schema", {"type": "object", "properties": {}}))
    except SchemaError as exc:
        raise ToolDefinitionError(str(exc)) from exc
    props = schema.get("properties", {})
    path_params = PARAM_RE.findall(path)
    for param in path_params:
        if param not in props:
            raise ToolDefinitionError(f"path parameter '{param}' must be a property of input_schema")
        if param not in schema.get("required", []):
            raise ToolDefinitionError(f"path parameter '{param}' must be required")
    query_params = data.get("query_params") or []
    if not isinstance(query_params, list) or any(q not in props for q in query_params):
        raise ToolDefinitionError("query_params must list properties of input_schema")
    if set(query_params) & set(path_params):
        raise ToolDefinitionError("a property can't be both a path and a query parameter")
    permission = data.get("required_permission") or None
    if permission is not None and permission not in ALL_PERMISSIONS:
        raise ToolDefinitionError(f"unknown permission '{permission}'")
    return {
        "name": name,
        "title": title,
        "description": description,
        "input_schema": schema,
        "service": service,
        "method": "GET",
        "path_template": path,
        "query_params": list(query_params),
        "required_permission": permission,
        "enabled": bool(data.get("enabled", True)),
    }


def build_request(path_template: str, query_params: list[str], args: dict[str, Any]) -> tuple[str, dict[str, str]]:
    """Fill the path (URL-encoded, so arguments can't add segments) and collect query parameters."""

    def fill(match: re.Match[str]) -> str:
        value = args.get(match.group(1))
        if value is None or value == "":
            raise SchemaError(f"missing required argument: {match.group(1)}")
        return quote(str(value), safe="")

    path = PARAM_RE.sub(fill, path_template)
    query: dict[str, str] = {}
    for name in query_params:
        value = args.get(name)
        if value is None:
            continue
        if isinstance(value, list):
            value = ",".join(str(v) for v in value)
        elif isinstance(value, bool):
            value = "true" if value else "false"
        query[name] = str(value)
    return path, query


SAMPLE_TEMPLATE: dict[str, Any] = {
    "version": 1,
    "description": "TenderHub custom MCP tools. Import with POST /api/mcp-tools/import. Tools are GET-only "
    "and run with the caller's own permissions.",
    "tools": [
        {
            "name": "tenders_in_district",
            "title": "Tenders in a district",
            "description": "Open tenders in one district of a state, newest first. Use for local opportunities.",
            "service": "tender",
            "method": "GET",
            "path_template": "/tenders/search",
            "query_params": ["states", "districts", "sort"],
            "input_schema": {
                "type": "object",
                "properties": {
                    "states": {"type": "string", "description": "State code, e.g. MH"},
                    "districts": {"type": "string", "description": "District name, e.g. Pune"},
                    "sort": {"type": "string", "enum": ["newest", "deadline", "value_desc"]},
                },
                "required": ["districts"],
            },
            "required_permission": "tender.view",
            "enabled": True,
        },
        {
            "name": "deadline_calendar",
            "title": "Deadline calendar",
            "description": "Bid deadlines, openings and pre-bid meetings between two dates (ISO format).",
            "service": "tender",
            "method": "GET",
            "path_template": "/calendar",
            "query_params": ["from", "to", "scope"],
            "input_schema": {
                "type": "object",
                "properties": {
                    "from": {"type": "string", "description": "Start date, e.g. 2026-12-01"},
                    "to": {"type": "string", "description": "End date, e.g. 2026-12-31"},
                    "scope": {"type": "string", "enum": ["watchlist", "mine", "all"]},
                },
                "required": ["from", "to"],
            },
            "required_permission": "tender.view",
            "enabled": True,
        },
        {
            "name": "top_buyers",
            "title": "Top buyers",
            "description": "Organisations that publish the most tenders, with counts and total value.",
            "service": "tender",
            "method": "GET",
            "path_template": "/metrics/top-buyers",
            "query_params": ["limit"],
            "input_schema": {
                "type": "object",
                "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 25}},
            },
            "required_permission": "analytics.view",
            "enabled": True,
        },
    ],
}
