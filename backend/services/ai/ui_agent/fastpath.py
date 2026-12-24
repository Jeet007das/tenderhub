"""Deciding without a model where possible.

- `match_route`: "open the audit log", "go to watchlist" -> that page, at no model cost.
- `wants_ui`: does a message ask to *do* something in the app (open, fill, create…), or is it only a question? Plain
  questions skip the router model and go straight to the normal answer.
"""

from __future__ import annotations

import re

from .contracts import RouteSpec

OPEN = re.compile(
    r"^\s*(?:please\s+)?(?:open|go\s+to|goto|take\s+me\s+to|navigate\s+to|switch\s+to|show(?:\s+me)?|bring\s+up|visit)"
    r"\s+(?:the\s+|my\s+)?(?P<target>[\w &/'-]{2,60}?)\s*(?:page|screen|section|tab)?\s*[.!]?\s*$",
    re.IGNORECASE,
)
ACTION_WORDS = re.compile(
    r"\b(open|go to|goto|go back|back to|take me|navigate|switch|show|display|view|bring up|fill|enter|type|create|"
    r"make|draft|add|edit|update|change|set|extend|remove|delete|publish|submit|save|turn (?:on|off)|enable|"
    r"disable|toggle|filter(?:ed)?|sort(?:ed)?|search(?: for)?|find|list|watch|bookmark|click|press|tap|select|"
    r"choose|pick|upload|import|apply|start|next|previous|scroll|tab|button|new tender|"
    r"kholo|bharo|banao|dikhao|dikha|jao|chalo|badlo)\b",
    re.IGNORECASE,
)
STOP = {"the", "my", "a", "an", "page", "screen", "section", "of", "for", "to"}


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP]


# Charts and tables are drawn in the chat by the normal answer; they need the screen only when the message also
# asks to go somewhere or do something there ("open analytics and show the chart").
VISUAL = re.compile(r"\b(chart|graph|plot|visuali[sz]e|visualization|pie|donut|histogram|treemap|funnel)\b", re.I)
SCREEN = re.compile(
    r"\b(open|go to|goto|take me|navigate|switch to|click|press|tap|fill|page|screen|tab|button|filter|sort)\b", re.I
)


def wants_ui(message: str) -> bool:
    if VISUAL.search(message) and not SCREEN.search(message):
        return False
    return bool(ACTION_WORDS.search(message))


def match_route(message: str, routes: list[RouteSpec]) -> RouteSpec | None:
    """A route whose title is exactly what an "open X" message names. Routes with :params never match."""
    found = OPEN.match(message)
    if not found:
        return None
    target = _words(found.group("target"))
    if not target:
        return None
    best: tuple[int, RouteSpec] | None = None
    for route in routes:
        if ":" in route.path:
            continue
        title = _words(route.title)
        if not title:
            continue
        if title == target or (len(target) >= 2 and target == title[-len(target) :]):
            score = 100 - len(title)
        elif set(target) == set(title):
            score = 90 - len(title)
        else:
            continue
        if best is None or score > best[0]:
            best = (score, route)
    return best[1] if best else None
