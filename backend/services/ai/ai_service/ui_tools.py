"""render_chart: a tool the assistant model calls to show data it already has as a chart, table or stat tiles.

It runs here, not on the MCP server: it fetches nothing, it only draws. The spec is validated by
tenderhub_common.ui_resources (the same rules as the MCP server's own charts) and becomes a UI resource that the chat
renders natively. A spec that can't be drawn comes back to the model as an error saying why, so it can correct it.
"""

from __future__ import annotations

import uuid
from typing import Any

import tenderhub_common.ui_resources as ui_resources

from .providers.base import ToolSpec

RENDER_CHART = "render_chart"

_SERIES = {
    "type": "array",
    "maxItems": ui_resources.MAX_SERIES,
    "items": {
        "type": "object",
        "properties": {
            "key": {"type": "string", "description": "The row field holding this series' numbers."},
            "label": {"type": "string"},
            "unit": {"type": "string", "enum": list(ui_resources.UNITS)},
            "type": {"type": "string", "enum": ["bar", "line", "area"], "description": "composed charts only"},
        },
        "required": ["key", "label"],
    },
}

RENDER_CHART_TOOL = ToolSpec(
    RENDER_CHART,
    "Show data in the chat as a chart, a table or stat tiles. Use it when the user asks for a chart, graph, "
    "visual, breakdown, trend, comparison or table, after you have the numbers from other tools. Pick the type: "
    "bar or hbar (compare categories; hbar for long names or many items), stacked_bar (parts of each category), "
    "line or area (change over time), stacked_area, pie or donut (shares of one whole, at most ~8 slices), "
    "scatter (two numbers per item; rows need x and y numbers, optional label), radar (several measures per "
    "item), radial, funnel (stages), treemap (sizes of many parts), composed (bars and lines together, all "
    "in the same unit: there is one value axis, so different units need two charts). Use "
    "kind=table for exact values, kind=stats for 2 to 6 headline numbers. Units: count, inr (rupees), pct, days, "
    "number. Rows hold the x field and one numeric field per series. Then write one or two sentences on what "
    "the chart shows; don't repeat every number.",
    {
        "type": "object",
        "properties": {
            "kind": {"type": "string", "enum": ["chart", "table", "stats"]},
            "type": {"type": "string", "enum": list(ui_resources.CHART_TYPES)},
            "title": {"type": "string"},
            "subtitle": {"type": "string"},
            "x": {
                "type": "object",
                "properties": {"key": {"type": "string"}, "label": {"type": "string"}},
                "required": ["key"],
            },
            "series": _SERIES,
            "unit": {"type": "string", "enum": list(ui_resources.UNITS)},
            "rows": {"type": "array", "items": {"type": "object"}, "maxItems": 300},
            "columns": {
                "type": "array",
                "maxItems": ui_resources.MAX_COLUMNS,
                "items": {
                    "type": "object",
                    "properties": {
                        "key": {"type": "string"},
                        "label": {"type": "string"},
                        "unit": {"type": "string", "enum": list(ui_resources.UNITS)},
                    },
                    "required": ["key", "label"],
                },
            },
            "items": {
                "type": "array",
                "maxItems": ui_resources.MAX_STATS,
                "items": {
                    "type": "object",
                    "properties": {
                        "label": {"type": "string"},
                        "value": {"type": ["number", "string"]},
                        "unit": {"type": "string", "enum": list(ui_resources.UNITS)},
                        "hint": {"type": "string"},
                    },
                    "required": ["label", "value"],
                },
            },
            "link": {"type": "string", "description": "Optional TenderHub page with more, e.g. /analytics"},
        },
        "required": ["kind", "title"],
    },
)


def render_chart(arguments: dict[str, Any]) -> tuple[str, bool, dict[str, Any] | None]:
    """(text for the model, ok, the UI resource)."""
    try:
        spec = ui_resources.normalize_spec(arguments | {"source": RENDER_CHART})
    except ui_resources.SpecError as exc:
        return f"The chart couldn't be drawn: {exc}. Fix the spec and call {RENDER_CHART} again.", False, None
    part = ui_resources.resource(spec, slug=f"{spec['kind']}-{uuid.uuid4().hex[:8]}")
    return f"Shown to the user: {part['text']}", True, part


def describe_render(arguments: dict[str, Any]) -> str:
    kind = arguments.get("type") if arguments.get("kind", "chart") == "chart" else arguments.get("kind")
    title = str(arguments.get("title") or "")[:60]
    return f"{str(kind or 'chart').replace('_', ' ')}: {title}" if title else str(kind or "chart")
