"""Server-side safety policy for one app pack: the risk of every action, blocked pages, fields the agent never
touches, and the communication rule (the agent never messages other people on its own)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

Risk = Literal["none", "low", "high", "blocked"]

# A click is judged by the words of the control's visible name: these never run on the agent's own (they reach other
# people or end the session) …
CLICK_BLOCKED = re.compile(
    r"\b(send|invite|e-?mail|message|ask|answer|reply|corrigendum|sign ?out|log ?out|share)\b", re.I
)
# … and these wait for the user's approval.
CLICK_HIGH = re.compile(
    r"\b(delete|remove|publish|submit|cancel|withdraw|award|approve|reject|suspend|reset|revoke|import|disable|"
    r"enable|deactivate|archive|pay|save settings)\b",
    re.I,
)
Communication = Literal["blocked", "approval"]


@dataclass(frozen=True, slots=True)
class Policy:
    app: str = "app"
    actions: dict[str, Risk] = field(default_factory=dict)
    communication_actions: frozenset[str] = frozenset()
    blocked_routes: frozenset[str] = frozenset()
    blocked_paths: tuple[str, ...] = ()
    never_fill: frozenset[str] = frozenset()
    communication: Communication = "blocked"

    @classmethod
    def load(cls, path: Path, communication: Communication = "blocked") -> Policy:
        data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
        return cls(
            app=str(data.get("app") or "app"),
            actions={str(k): v for k, v in (data.get("actions") or {}).items() if v in ("low", "high", "blocked")},
            communication_actions=frozenset(map(str, data.get("communication") or [])),
            blocked_routes=frozenset(map(str, data.get("blocked_routes") or [])),
            blocked_paths=tuple(map(str, data.get("blocked_paths") or [])),
            never_fill=frozenset(s.lower() for s in data.get("never_fill") or []),
            communication=communication,
        )

    def action_risk(self, action_id: str) -> Risk:
        if action_id in self.communication_actions:
            return "blocked" if self.communication == "blocked" else "high"
        return self.actions.get(action_id, "high")  # unknown actions always wait for the user

    def is_communication(self, action_id: str) -> bool:
        return action_id in self.communication_actions

    def path_allowed(self, path: str) -> bool:
        clean = path.split("?", 1)[0].split("#", 1)[0] or "/"
        if "://" in path or path.startswith("//") or not path.startswith("/"):
            return False  # only paths inside this app
        return not any(clean == p or clean.startswith(p + "/") for p in self.blocked_paths)

    def route_allowed(self, route_id: str | None) -> bool:
        return not route_id or route_id not in self.blocked_routes

    def field_allowed(self, name: str) -> bool:
        leaf = name.rsplit(".", 1)[-1].lower()
        return leaf not in self.never_fill and "password" not in leaf

    def click_risk(self, name: str, href: str | None = None) -> Risk:
        """A click by visible name. A link is as safe as the page it opens; a button by what its name says."""
        if href is not None and href != "external" and not self.path_allowed(href):
            return "blocked"
        if href == "external" or CLICK_BLOCKED.search(name):
            return "blocked"
        return "high" if CLICK_HIGH.search(name) else "low"

    def step_risk(self, action: str, args: dict[str, Any]) -> Risk:
        if action in ("read_view", "highlight"):
            return "none"
        if action == "navigate":
            path = str(args.get("path") or "/")
            if not self.route_allowed(args.get("route_id")) or (args.get("path") and not self.path_allowed(path)):
                return "blocked"
            return "low"
        if action == "fill_form":
            values = args.get("values") or {}
            if any(not self.field_allowed(str(k)) for k in values):
                return "blocked"
            return "low"
        if action == "press":
            return self.action_risk(str(args.get("action_id") or ""))
        if action == "click":
            href = args.get("href")
            return self.click_risk(str(args.get("name") or ""), str(href) if href else None)
        return "blocked"
