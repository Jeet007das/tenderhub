"""MCP-UI resources for TenderHub's chat: charts, tables and stat tiles described as data, not HTML.

A tool result may carry a UI resource next to its text (MCP's EmbeddedResource with a `ui://tenderhub/...` uri). The
chat renders TenderHub's own resources natively (theme, accessibility and the UI agent's Playwright all see them);
there is no HTML to sandbox. Everything here is validated and capped on the server, because the spec may have been
written by a language model.

    {"uri": "ui://tenderhub/chart/<slug>", "mimeType": UI_MIME, "name": title, "text": alt, "spec": spec}

The spec (version 1):
    kind "chart": type, title, subtitle?, x {key, label?}, series [{key, label, unit?, type?}], rows [{...}], unit?
    kind "table": title, columns [{key, label, unit?}], rows [{...}]
    kind "stats": title, items [{label, value, unit?, hint?}]
    any kind: link? (an in-app path such as /analytics?months=12), source? (the tool the data came from)
"""

from __future__ import annotations

import math
import re
from typing import Any

UI_MIME = "application/vnd.tenderhub.ui+json"
UI_SCHEME = "ui://tenderhub/"
VERSION = 1

CHART_TYPES = (
    "bar",
    "hbar",
    "stacked_bar",
    "line",
    "area",
    "stacked_area",
    "pie",
    "donut",
    "scatter",
    "radar",
    "radial",
    "funnel",
    "treemap",
    "composed",
)
UNITS = ("count", "inr", "pct", "days", "number")
MAX_ROWS = {"scatter": 300, "line": 120, "area": 120, "stacked_area": 120, "composed": 120}
DEFAULT_MAX_ROWS = 60
MAX_SERIES = 8
MAX_SCATTER_SERIES = 3
MAX_SLICES = 8  # pie, donut, funnel, radial, treemap: the rest folds into "Other"
MAX_TABLE_ROWS = 50
MAX_COLUMNS = 8
MAX_STATS = 8
SINGLE_SERIES = frozenset({"pie", "donut", "funnel", "radial", "treemap"})
_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,39}$")
_SLUG = re.compile(r"[^a-z0-9_]+")


class SpecError(ValueError):
    """The spec can't be drawn; the message says why, for the model to correct it."""


def _text(value: Any, limit: int) -> str:
    return " ".join(str(value if value is not None else "").split())[:limit]


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, str):
        cleaned = value.replace(",", "").replace("₹", "").replace("%", "").strip()
        try:
            n = float(cleaned)
        except ValueError:
            return None
        return n if math.isfinite(n) else None
    return None


def _unit(value: Any, default: str = "number") -> str:
    return value if value in UNITS else default


def _link(value: Any) -> str | None:
    """Only a path inside the app (never another site or a script)."""
    if not isinstance(value, str):
        return None
    path = value.strip()[:300]
    if not path.startswith("/") or path.startswith("//") or "\\" in path or any(c.isspace() for c in path):
        return None
    return path


def _key(value: Any, what: str) -> str:
    key = str(value or "")
    if not _KEY.match(key):
        raise SpecError(f"{what} {key!r} must be a simple key (letters, digits, _), e.g. 'count'")
    return key


def _chart(raw: dict[str, Any]) -> dict[str, Any]:
    kind = str(raw.get("type") or "bar")
    if kind not in CHART_TYPES:
        raise SpecError(f"unknown chart type {kind!r}: use one of {', '.join(CHART_TYPES)}")
    x_raw: dict[str, Any] = raw["x"] if isinstance(raw.get("x"), dict) else {"key": raw.get("x")}
    x_key = _key(x_raw.get("key"), "x.key")
    series_raw = [s for s in (raw.get("series") or []) if isinstance(s, dict)]
    if not series_raw:
        raise SpecError("a chart needs at least one series {key, label}")
    if kind in SINGLE_SERIES:
        series_raw = series_raw[:1]
    unit = _unit(raw.get("unit"))
    series: list[dict[str, Any]] = []
    for s in series_raw[:MAX_SERIES]:
        item: dict[str, Any] = {
            "key": _key(s.get("key"), "series key"),
            "label": _text(s.get("label") or s.get("key"), 60),
            "unit": _unit(s.get("unit"), unit),
        }
        if kind == "composed":
            item["type"] = s.get("type") if s.get("type") in ("bar", "line", "area") else "bar"
        series.append(item)
    if kind == "composed" and len({s["unit"] for s in series}) > 1:
        raise SpecError("a composed chart has one value axis: give every series the same unit, or draw two charts")
    if kind == "scatter":
        series = series[:MAX_SCATTER_SERIES]  # more groups than three can't be told apart by colour alone
    keys = [s["key"] for s in series]
    rows: list[dict[str, Any]] = []
    for r in raw.get("rows") or raw.get("data") or []:
        if not isinstance(r, dict):
            continue
        x_value = r.get(x_key)
        if x_value is None or x_value == "":
            continue
        row: dict[str, Any] = {x_key: _number(x_value) if kind == "scatter" else _text(x_value, 60)}
        if kind == "scatter" and row[x_key] is None:
            continue
        values = {k: _number(r.get(k)) for k in keys}
        if all(v is None for v in values.values()):
            continue
        row.update(values)
        if kind == "scatter" and r.get("label") is not None:
            row["label"] = _text(r.get("label"), 60)
        rows.append(row)
    if not rows:
        raise SpecError(f"no rows have an {x_key!r} value and a number for {', '.join(keys)}")
    rows = rows[: MAX_ROWS.get(kind, DEFAULT_MAX_ROWS)]
    if kind in SINGLE_SERIES:
        rows = _fold(rows, x_key, keys[0])
    return {
        "kind": "chart",
        "type": kind,
        "x": {"key": x_key, "label": _text(x_raw.get("label") or "", 60)},
        "series": series,
        "rows": rows,
        "unit": unit,
    }


def _fold(rows: list[dict[str, Any]], x_key: str, key: str) -> list[dict[str, Any]]:
    """Slices sorted largest first, negative values dropped, the tail folded into "Other"."""
    kept = sorted((r for r in rows if (r.get(key) or 0) > 0), key=lambda r: -(r.get(key) or 0))
    if len(kept) <= MAX_SLICES:
        return kept
    head, tail = kept[: MAX_SLICES - 1], kept[MAX_SLICES - 1 :]
    return [*head, {x_key: "Other", key: sum(r.get(key) or 0 for r in tail)}]


def _table(raw: dict[str, Any]) -> dict[str, Any]:
    columns: list[dict[str, Any]] = []
    for c in (raw.get("columns") or [])[:MAX_COLUMNS]:
        if isinstance(c, dict):
            col = {"key": _key(c.get("key"), "column key"), "label": _text(c.get("label") or c.get("key"), 40)}
            if c.get("unit") in UNITS:
                col["unit"] = c["unit"]
            columns.append(col)
    if not columns:
        raise SpecError("a table needs columns [{key, label}]")
    rows = []
    for r in (raw.get("rows") or raw.get("data") or [])[:MAX_TABLE_ROWS]:
        if isinstance(r, dict):
            row = {}
            for c in columns:
                v = r.get(c["key"])
                row[c["key"]] = _number(v) if c.get("unit") else (None if v is None else _text(v, 120))
            rows.append(row)
    if not rows:
        raise SpecError("a table needs at least one row")
    return {"kind": "table", "columns": columns, "rows": rows}


def _stats(raw: dict[str, Any]) -> dict[str, Any]:
    items = []
    for s in (raw.get("items") or [])[:MAX_STATS]:
        if not isinstance(s, dict) or not s.get("label"):
            continue
        number = _number(s.get("value"))
        item: dict[str, Any] = {
            "label": _text(s["label"], 40),
            "value": number if number is not None else _text(s.get("value"), 30),
            "unit": _unit(s.get("unit")),
        }
        if s.get("hint"):
            item["hint"] = _text(s["hint"], 80)
        items.append(item)
    if not items:
        raise SpecError("stats need items [{label, value}]")
    return {"kind": "stats", "items": items}


def normalize_spec(raw: Any) -> dict[str, Any]:
    """A drawable spec, or SpecError. Unknown keys are dropped; text is trimmed; numbers are numbers."""
    if not isinstance(raw, dict):
        raise SpecError("the spec must be an object")
    kind = str(raw.get("kind") or ("table" if raw.get("columns") else "stats" if raw.get("items") else "chart"))
    body = {"chart": _chart, "table": _table, "stats": _stats}.get(kind)
    if body is None:
        raise SpecError("kind must be chart, table or stats")
    spec = {"version": VERSION, **body(raw), "title": _text(raw.get("title") or "Chart", 120)}
    if raw.get("subtitle"):
        spec["subtitle"] = _text(raw["subtitle"], 200)
    if link := _link(raw.get("link")):
        spec["link"] = link
    if raw.get("source"):
        spec["source"] = _text(raw["source"], 60)
    return spec


def fmt(value: Any, unit: str = "number") -> str:
    """A number as people read it: 836, ₹2.4 crore, 12.5%."""
    if not isinstance(value, int | float):
        return str(value)
    if unit == "inr":
        for size, name in ((1e7, "crore"), (1e5, "lakh")):
            if abs(value) >= size:
                return f"₹{value / size:.2f}".rstrip("0").rstrip(".") + f" {name}"
        return f"₹{value:,.0f}"
    text = f"{value:,.0f}" if float(value).is_integer() else f"{value:,.2f}".rstrip("0").rstrip(".")
    return text + ("%" if unit == "pct" else " days" if unit == "days" else "")


def describe(spec: dict[str, Any]) -> str:
    """Plain text for screen readers, chat history and the model: what the resource shows."""
    title = spec.get("title") or "Chart"
    if spec.get("kind") == "stats":
        parts = [f"{s['label']}: {fmt(s['value'], s.get('unit', 'number'))}" for s in spec.get("items", [])]
        return f"{title} — " + "; ".join(parts)
    rows = spec.get("rows") or []
    if spec.get("kind") == "table":
        return f"{title}: a table of {len(rows)} row{'s' if len(rows) != 1 else ''}."
    labels = ", ".join(s["label"] for s in spec.get("series", []))
    kind = str(spec.get("type", "chart")).replace("_", " ")
    return f"{title}: a {kind} chart of {labels} over {len(rows)} {spec.get('x', {}).get('key', 'point')}s."


def resource(spec: dict[str, Any], *, slug: str) -> dict[str, Any]:
    """The UI resource for a normalized spec."""
    clean = _SLUG.sub("-", slug.lower()).strip("-")[:60] or "view"
    return {
        "uri": f"{UI_SCHEME}{spec.get('kind', 'chart')}/{clean}",
        "mimeType": UI_MIME,
        "name": spec.get("title", "Chart"),
        "text": describe(spec),
        "spec": spec,
    }


def from_resource(uri: str, mime: str, payload: Any) -> dict[str, Any] | None:
    """A resource from a tool result, re-validated (None when it isn't a TenderHub UI resource or can't be drawn)."""
    if not uri.startswith(UI_SCHEME) or mime != UI_MIME:
        return None
    try:
        spec = normalize_spec(payload.get("spec") if isinstance(payload, dict) and "spec" in payload else payload)
    except SpecError:
        return None
    return resource(spec, slug=uri.removeprefix(UI_SCHEME).split("/", 1)[-1])
