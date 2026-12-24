"""Reading what a step left on the page: details the user still has to give, errors that stop the run, and the
nearest control when a click named one the page doesn't have.

The page reports problems it can see (lib/agent problems.ts): field errors, error alerts and toasts, failed requests,
whole-page states (not found, no access, a crash) and script errors. This module decides which of them end a step
and turns field-level ones into a single question for the user.
"""

from __future__ import annotations

import re
from typing import Any

from .contracts import AppManifest
from .planner import problems_brief

MAX_DETAILS = 12
_WORD = re.compile(r"[a-z0-9]+")
_INDEX = re.compile(r"[.[](\d+)\]?")


def _labels(app: AppManifest) -> dict[str, str]:
    return {f.name: f.label or f.name for form in app.forms for f in form.fields}


def _label(path: str, labels: dict[str, str]) -> str:
    """'boq.2.quantity' -> 'Bill of quantities (rows), row 3: quantity'; a plain field -> its label."""
    root = re.split(r"[.[]", path, maxsplit=1)[0]
    label = labels.get(root, root.replace("_", " "))
    if root == path:
        return label
    rest = path[len(root) :]
    row = _INDEX.search(rest)
    leaf = rest.rsplit(".", 1)[-1].strip("[]") if "." in rest else ""
    where = f", row {int(row.group(1)) + 1}" if row else ""
    return f"{label}{where}" + (f": {leaf.replace('_', ' ')}" if leaf and not leaf.isdigit() else "")


def missing_details(app: AppManifest, result: dict[str, Any]) -> list[str]:
    """Field-level reasons a step didn't go through, as 'Label: message' lines (no duplicates)."""
    labels = _labels(app)
    detail: dict[str, Any] = result["detail"] if isinstance(result.get("detail"), dict) else {}
    pairs: list[tuple[str, str]] = []
    for issue in detail.get("issues") or []:
        if isinstance(issue, dict) and issue.get("field"):
            pairs.append((str(issue["field"]), str(issue.get("message") or "missing")))
    for source in (detail.get("errors"), result.get("errors")):
        if isinstance(source, dict):
            pairs.extend((str(k), str(v)) for k, v in source.items())
    problems: dict[str, Any] = result["problems"] if isinstance(result.get("problems"), dict) else {}
    for f in problems.get("fields") or []:
        if isinstance(f, dict) and f.get("message"):
            name = str(f.get("name") or "")
            text = _label(name, labels) if name else str(f.get("label") or "a field")
            pairs.append((f"@{text}", str(f["message"])))
    out: list[str] = []
    seen: set[str] = set()
    for path, message in pairs:
        text = path[1:] if path.startswith("@") else _label(path, labels)
        key = text.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(f"{text}: {message[:160]}")
    return out[:MAX_DETAILS]


def details_question(lines: list[str], extra: str = "") -> str:
    listed = "\n".join(f"- {line}" for line in lines)
    tail = f"\n\n{extra.strip()}" if extra.strip() else ""
    return (
        f"These details are missing or need a change before I can go on:\n{listed}{tail}\n\n"
        "Please provide them, or tell me to choose sensible values for the ones you don't mind."
    )


def stopping_problems(action: str, problems: Any) -> list[str]:
    """Problems that mean the step didn't really work, though the action itself reported success."""
    if not isinstance(problems, dict):
        return []
    lines: list[str] = []
    for st in problems.get("states") or []:
        if isinstance(st, dict):
            lines.append(f"the page shows {str(st.get('kind') or 'an error').replace('_', ' ')}: {st.get('text')}")
    if action != "navigate":
        brief = problems_brief(
            {
                "alerts": [a for a in problems.get("alerts") or [] if isinstance(a, dict) and a.get("tone") == "error"],
                "toasts": [t for t in problems.get("toasts") or [] if isinstance(t, dict) and t.get("type") == "error"],
                "api": [
                    r
                    for r in problems.get("api") or []
                    if isinstance(r, dict) and str(r.get("method") or "GET").upper() != "GET"
                ],
            }
        )
        lines.extend(brief)
    return [line[:240] for line in lines[:6]]


def field_problems(action: str, problems: Any) -> bool:
    """A click or press that left field errors on screen (e.g. Next on a step with an empty required field)."""
    return action in ("press", "click") and isinstance(problems, dict) and bool(problems.get("fields"))


def closest_control(name: str, controls: Any, tried: set[str]) -> dict[str, Any] | None:
    """The page's control whose visible name is nearest the one asked for (shared words, then containment)."""
    want = set(_WORD.findall(name.lower()))
    if not want or not isinstance(controls, list):
        return None
    best: tuple[float, dict[str, Any]] | None = None
    for c in controls:
        if not isinstance(c, dict) or not c.get("name") or str(c["name"]).lower() in tried:
            continue
        have = set(_WORD.findall(str(c["name"]).lower()))
        if not have:
            continue
        score = len(want & have) / len(want | have)
        if score == 0 and any(w in str(c["name"]).lower() for w in want if len(w) > 3):
            score = 0.2
        if score > 0 and (best is None or score > best[0]):
            best = (score, c)
    return best[1] if best and best[0] >= 0.2 else None
