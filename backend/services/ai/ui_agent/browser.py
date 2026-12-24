"""The browser executor: the agent works in the user's own browser tab through a BrowserPort.

TenderHub's port is Playwright MCP in extension mode, attached to the admin's Chrome through the Playwright Extension
(ai_service/browser_mcp.py). TabDriver finds the user's tab among the tabs the extension shares (the page hook,
window.__tenderhubAgent, reports its tab id), then carries out plan steps:

- navigate, read_view, highlight: TenderHub's own router and page state, through browser_evaluate on the page hook, so
  the page never reloads and the chat in the same tab keeps streaming;
- fill_form: Playwright types into and clicks each control (browser_fill_form, browser_type, browser_click on the
  selectors the page hook reports) and moves between wizard steps with real clicks; the page's own form state is the
  check afterwards;
- press: Playwright clicks the real button; the page turns that click into its registered action, so the result
  comes back structured;
- click: any visible button, tab, link, switch or menu item by its accessible name. The page hook finds and marks it
  (h.armClick) and Playwright clicks it.

Around every step the page hook marks a point (h.mark) and afterwards reports what went wrong since then (h.problems):
field errors, error alerts and toasts, failed requests, error pages and script errors. When a step fails, new errors
in the browser console are added to the message.

A control Playwright can't reach falls back to the in-page action for that field or button only, and the activity log
says so. Every Playwright action is shown in the log as a "browser" tool call. Values are never logged.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from . import events as ev
from .ports import BrowserPort

HOOK = "window.__tenderhubAgent"
TEXT_CONTROLS = frozenset({"text", "datetime", "date"})
PICK_CONTROLS = frozenset({"select", "combobox", "multi"})

_SECTION = re.compile(r"^### (\w[\w ]*)\n(.*?)(?=^### |\Z)", re.S | re.M)
_TAB = re.compile(r"^- (\d+): (\(current\) )?\[(.*?)\]\((.*)\)\s*$", re.M)
_SECRET = re.compile(r"(token=)[^&\s\"']+", re.I)
_BEARER = re.compile(r"(bearer\s+)[A-Za-z0-9._~+/=-]+", re.I)
_ERRORS = re.compile(r"Errors:\s*(\d+)")
# How long the page may keep working (saving, loading) after a step before its problems are read.
SETTLE_MS = {"fill_form": 2500, "press": 2500, "click": 1500}

log = logging.getLogger("ui_agent.browser")

Emit = Callable[[dict[str, Any]], None]


class HookMissing(Exception):
    """The tab has no TenderHub agent hook (not TenderHub, signed out, or the agent isn't enabled for the user)."""


@dataclass(frozen=True, slots=True)
class TabInfo:
    index: int
    current: bool
    title: str
    url: str


def sections(text: str) -> dict[str, str]:
    """Playwright MCP answers in markdown sections ("### Result", "### Error", "### Page" …)."""
    return {m.group(1).strip(): m.group(2).strip() for m in _SECTION.finditer(text or "")}


def error_text(text: str) -> str:
    found = sections(text).get("Error") or (text or "").strip()
    return found.splitlines()[0][:300] if found else "failed"


def connect_failure(text: str) -> str:
    """Why the browser couldn't be reached: "not_installed" (no Playwright Extension in the browser profile) or
    "not_connected" (unreachable, not allowed in time, or a token the extension rejects)."""
    return "not_installed" if "extension not found" in (text or "").lower() else "not_connected"


def redact(text: str) -> str:
    return _BEARER.sub(r"\1<redacted>", _SECRET.sub(r"\1<redacted>", text))


def console_errors(text: str) -> tuple[int, list[str]]:
    """browser_console_messages(level=error) -> (errors so far, the error lines)."""
    body = sections(text).get("Result") or sections(text).get("Console") or text or ""
    found = _ERRORS.search(body)
    lines = [ln.strip() for ln in body.splitlines() if ln.strip().startswith("[ERROR]")]
    return (int(found.group(1)) if found else len(lines)), lines


def parse_tabs(text: str) -> list[TabInfo]:
    body = sections(text).get("Result", text or "")
    return [TabInfo(int(m.group(1)), bool(m.group(2)), m.group(3), m.group(4)) for m in _TAB.finditer(body)]


def origin_of(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}" if parts.scheme and parts.netloc else ""


def js(value: Any) -> str:
    """A JavaScript literal for a JSON value (ASCII-only, so U+2028/2029 can't break the function source)."""
    return json.dumps(value, ensure_ascii=True, default=str)


class TabDriver:
    """Carries out plan steps in one user's tab. One per run segment; the port (the browser session) is shared."""

    def __init__(
        self,
        port: BrowserPort,
        tab_id: str,
        origins: tuple[str, ...],
        *,
        connect_timeout: float = 90.0,
        action_timeout: float = 30.0,
        group: str = "",
    ) -> None:
        self.port = port
        self.tab_id = tab_id
        self.origins = tuple(o.rstrip("/") for o in origins)
        self.connect_timeout = connect_timeout
        self.action_timeout = action_timeout
        self.group = group  # the browser's tab group for the agent's tabs (Playwright MCP --session-name)
        self._sub = 0

    # ---- low level ------------------------------------------------------------------------------------------------
    async def _call(self, tool: str, arguments: dict[str, Any], seconds: float | None = None) -> tuple[str, bool]:
        try:
            return await self.port.call(tool, arguments, seconds=seconds or self.action_timeout)
        except Exception as exc:  # the port should not raise; never let it end the run
            return f"### Error\n{type(exc).__name__}", False

    async def evaluate(self, function: str, seconds: float | None = None) -> tuple[Any, bool, str]:
        text, ok = await self._call("browser_evaluate", {"function": function, "format": "json"}, seconds)
        if not ok:
            return None, False, error_text(text)
        raw = sections(text).get("Result", "")
        try:
            return json.loads(raw) if raw else None, True, ""
        except ValueError:
            return None, False, "The page's answer couldn't be read."

    async def hook(self, expression: str, seconds: float | None = None) -> Any:
        """Call the page hook as `h`; raises HookMissing when the tab has none."""
        function = (
            f"async () => {{ const h = {HOOK}; if (!h) return {{ __missing: true }}; return await {expression}; }}"
        )
        value, ok, error = await self.evaluate(function, seconds)
        if ok and isinstance(value, dict) and value.get("__missing"):
            raise HookMissing
        if not ok:
            raise RuntimeError(error)
        return value

    def _start(self, emit: Emit, parent: str, step_id: str | None, tool: str, label: str, args: dict[str, Any]):
        self._sub += 1
        call_id = f"{parent}.{self._sub}"
        emit_all(emit, ev.tool_call(call_id, tool, "browser", label, args, step_id))
        return call_id, time.perf_counter()

    @staticmethod
    def _end(emit: Emit, started: tuple[str, float], ok: bool, content: Any) -> None:
        call_id, t0 = started
        emit(ev.tool_result(call_id, ok, content, int((time.perf_counter() - t0) * 1000)))

    async def _act_tool(
        self,
        emit: Emit,
        parent: str,
        step_id: str | None,
        tool: str,
        label: str,
        args: dict[str, Any],
        shown: dict[str, Any] | None = None,
    ) -> bool:
        """One visible Playwright action, shown in the activity log (`shown` replaces the raw arguments there)."""
        if shown is None:
            shown = {k: v for k, v in args.items() if k != "target"}
        started = self._start(emit, parent, step_id, tool, label, shown)
        text, ok = await self._call(tool, args)
        self._end(emit, started, ok, "done" if ok else error_text(text))
        return ok

    # ---- the tab ----------------------------------------------------------------------------------------------------
    async def _is_mine(self) -> bool:
        value, ok, _ = await self.evaluate(f"() => ({HOOK} ? {HOOK}.tabId() : null)")
        return ok and value == self.tab_id

    async def attach(self, emit: Emit) -> str | None:
        """Make the user's own tab the browser's current tab. None when attached, else why not."""
        if not self.port.connected:
            emit(
                ev.log(
                    "info",
                    "Connecting to your Chrome through Playwright MCP. If Chrome shows the Playwright Extension's "
                    "connect page, choose this TenderHub tab and allow it.",
                )
            )
        text, ok = await self._call("browser_tabs", {"action": "list"}, seconds=self.connect_timeout)
        if not ok:
            reason = connect_failure(text)
            log.warning("browser unavailable (%s): %s", reason, redact(error_text(text)))
            return reason
        tabs = [t for t in parse_tabs(text) if origin_of(t.url) in self.origins]
        for tab in sorted(tabs, key=lambda t: not t.current):
            if not tab.current:
                _, selected = await self._call("browser_tabs", {"action": "select", "index": tab.index})
                if not selected:
                    continue
            if await self._is_mine():
                return None
        return "tab_not_shared"

    async def ensure(self, emit: Emit) -> str | None:
        """Before each step: still on the user's tab (re-attach if the current tab changed)."""
        if self.port.connected and await self._is_mine():
            return None
        return await self.attach(emit)

    # ---- steps ------------------------------------------------------------------------------------------------------
    async def run(
        self,
        name: str,
        args: dict[str, Any],
        *,
        label: str,
        call_id: str,
        step_id: str | None,
        emit: Emit,
        cancelled: Callable[[], bool] = lambda: False,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        watched = name in SETTLE_MS
        mark: Any = None
        errors_before = await self._console_count() if watched else None
        try:
            if watched:
                mark = await self._mark()
            if name == "fill_form":
                result = await self._fill(args, call_id, step_id, emit, cancelled)
            elif name == "press":
                result = await self._press(args, label, call_id, step_id, emit)
            elif name == "click":
                result = await self._click(args, label, call_id, step_id, emit)
            elif name in ("navigate", "read_view", "highlight"):
                result = await self._act(name, args, label, call_id, step_id, emit)
            else:
                result = {"ok": False, "error": "unknown_action", "message": f'Unknown app action "{name}".'}
        except HookMissing:
            result = {
                "ok": False,
                "error": "hook_missing",
                "message": "TenderHub's agent hook isn't on this tab any more (signed out or reloaded elsewhere).",
            }
        except RuntimeError as exc:
            result = {"ok": False, "error": "browser_failed", "message": str(exc)[:300]}
        if watched and mark is not None and "problems" not in result and result.get("error") != "hook_missing":
            problems = await self._problems(mark, SETTLE_MS[name])
            if problems is not None:
                result["problems"] = problems
        if errors_before is not None and (not result.get("ok") or (result.get("problems") or {}).get("blocking")):
            fresh = await self._console_since(errors_before)
            if fresh:
                result["console"] = fresh
                if not result.get("ok"):
                    result["message"] = (str(result.get("message") or "") + " Console: " + fresh[-1])[:400]
        await self._release()
        result.setdefault("duration_ms", int((time.perf_counter() - started) * 1000))
        result["via"] = "playwright"
        return result

    async def _mark(self) -> Any:
        """A point to read problems from; None on a page hook without problem tracking (version 1)."""
        try:
            return await self.hook("h.mark()", seconds=5)
        except RuntimeError:
            return None

    async def _problems(self, mark: Any, settle_ms: int) -> dict[str, Any] | None:
        try:
            value = await self.hook(f"h.problems({js(mark)}, {js({'settleMs': int(settle_ms)})})", seconds=15)
        except HookMissing, RuntimeError:
            return None
        return value if isinstance(value, dict) else None

    async def _console_count(self) -> int | None:
        text, ok = await self._call("browser_console_messages", {"level": "error"}, seconds=5)
        return console_errors(text)[0] if ok else None

    async def _console_since(self, before: int) -> list[str]:
        """Console errors logged since the step began (redacted, short)."""
        text, ok = await self._call("browser_console_messages", {"level": "error"}, seconds=5)
        if not ok:
            return []
        count, lines = console_errors(text)
        fresh = lines[-(count - before) :] if count > before else []
        return [redact(line)[:240] for line in fresh[-3:]]

    async def _release(self) -> None:
        try:
            await self.hook("h.driving(false)", seconds=5)
        except Exception:
            return

    async def _act(
        self, name: str, args: dict[str, Any], label: str, parent: str, step_id: str | None, emit: Emit
    ) -> dict[str, Any]:
        what = {
            "navigate": "TenderHub router",
            "read_view": "Read the page",
            "highlight": "Point at it",
            "press": "Run the page's action",
            "click": "Click through the page",
            "fill_form": "Set through the form",
        }.get(name, name)
        shown = {"call": f"{HOOK}.act", "action": name} | {k: v for k, v in args.items() if k != "values"}
        started = self._start(emit, parent, step_id, "browser_evaluate", f"{what}: {label}", shown)
        try:
            value = await self.hook(f"h.act({js(name)}, {js(args)})", seconds=40)
        except (HookMissing, RuntimeError) as exc:
            self._end(emit, started, False, "The page hook is missing" if isinstance(exc, HookMissing) else str(exc))
            raise
        if not isinstance(value, dict):
            self._end(emit, started, False, "no answer")
            return {"ok": False, "error": "browser_failed", "message": "The page didn't answer."}
        ok = bool(value.get("ok"))
        self._end(emit, started, ok, str(value.get("path") or ("done" if ok else value.get("error") or "failed")))
        return value

    async def _press(
        self, args: dict[str, Any], label: str, parent: str, step_id: str | None, emit: Emit
    ) -> dict[str, Any]:
        action_id = str(args.get("action_id") or "")
        armed = await self.hook(f"h.armPress({js(action_id)}, {js(args.get('args') or {})})")
        target = armed.get("target") if isinstance(armed, dict) else None
        if target:
            if await self._act_tool(emit, parent, step_id, "browser_click", f"Click {label}", {"target": target}):
                result = await self.hook("h.pressResult(20000)", seconds=35)
                if isinstance(result, dict):
                    return result | {"clicked": True}
            await self.hook("h.disarm()")
            emit(ev.log("info", f"Playwright couldn't click {label}; ran the page's own action instead.", step_id))
        else:
            emit(ev.log("info", f"{label}: no button for it on screen, so I ran the page's own action.", step_id))
        return await self._act("press", args, label, parent, step_id, emit)

    async def _click(
        self, args: dict[str, Any], label: str, parent: str, step_id: str | None, emit: Emit
    ) -> dict[str, Any]:
        name = str(args.get("name") or "")
        role = args.get("role") or None
        nth = int(args.get("nth") or 0)
        armed = await self.hook(f"h.armClick({js(role)}, {js(name)}, {nth})")
        if not isinstance(armed, dict):
            return {"ok": False, "error": "browser_failed", "message": "The page didn't answer."}
        target = armed.get("target")
        if not target:
            return {
                "ok": False,
                "error": str(armed.get("error") or "no_match"),
                "message": str(armed.get("message") or f'Nothing named "{name}" on this page.'),
                "controls": armed.get("controls") or [],
            }
        clicked: dict[str, Any] = armed["clicked"] if isinstance(armed.get("clicked"), dict) else {"name": name}
        shown = {"name": clicked.get("name"), "role": clicked.get("role")}
        if not await self._act_tool(
            emit, parent, step_id, "browser_click", f"Click {label}", {"target": target}, shown
        ):
            emit(ev.log("info", f"Playwright couldn't click {label}; clicked it through the page instead.", step_id))
            return await self._act("click", args, label, parent, step_id, emit)
        await asyncio.sleep(0.4)
        page = await self.hook("h.page()")
        result: dict[str, Any] = {"ok": True, "clicked": clicked, "page": page if isinstance(page, dict) else None}
        if isinstance(page, dict) and page.get("path"):
            result["path"] = page["path"]
        if int(armed.get("matches") or 1) > 1:
            result["message"] = f"{armed['matches']} controls have that name; clicked number {nth + 1}."
        return result

    async def _fill(
        self,
        args: dict[str, Any],
        parent: str,
        step_id: str | None,
        emit: Emit,
        cancelled: Callable[[], bool],
    ) -> dict[str, Any]:
        form_id = str(args.get("form_id") or "")
        values: dict[str, Any] = dict(args.get("values") or {})
        plan = await self.hook(f"h.groups({js(form_id)}, {js(values)})")
        if not isinstance(plan, dict) or not plan.get("ok"):
            plan = plan if isinstance(plan, dict) else {}
            return {"ok": False, "error": plan.get("error") or "form_not_found", "message": plan.get("message", "")}
        skipped: dict[str, str] = dict(plan.get("skipped") or {})
        leftover: list[str] = []
        labels: dict[str, str] = {}
        for group in plan.get("groups") or []:
            names = [n for n in group.get("names") or [] if n in values]
            if cancelled():
                return {"ok": False, "error": "cancelled", "message": "Stopped."}
            if group.get("target"):
                step = str(group.get("step") or "")
                if not await self._act_tool(
                    emit, parent, step_id, "browser_click", f"Go to the {step} step", {"target": group["target"]}
                ):
                    leftover.extend(names)
                    continue
                await asyncio.sleep(0.3)
            info = await self.hook(f"h.targets({js(form_id)}, {js({n: values[n] for n in names})})")
            fields = info.get("fields") if isinstance(info, dict) else None
            if not isinstance(fields, list):
                leftover.extend(names)
                continue
            for field in fields:
                labels[str(field.get("name"))] = str(field.get("label") or field.get("name"))
            leftover.extend(await self._type_fields(fields, values, parent, step_id, emit))
            leftover.extend(await self._pick_fields(fields, values, parent, step_id, emit, cancelled))
        settled = await self.hook(f"h.settle({js(form_id)}, {js(values)})")
        settled = settled if isinstance(settled, dict) else {}
        missing = sorted({*leftover, *(settled.get("mismatched") or [])} - set(skipped))
        if missing:
            which = ", ".join(labels.get(n, n) for n in missing)
            emit(ev.log("info", f"Playwright couldn't set {which}; set through the form's own API instead.", step_id))
            await self._act(
                "fill_form",
                {"form_id": form_id, "values": {n: values[n] for n in missing if n in values}},
                which,
                parent,
                step_id,
                emit,
            )
            again = await self.hook(f"h.settle({js(form_id)}, {js(values)})")
            settled = again if isinstance(again, dict) else settled
        return {
            "ok": bool(settled.get("ok", True)),
            "set": list(settled.get("set") or []),
            "errors": dict(settled.get("errors") or {}),
            "skipped": skipped,
            "page": settled.get("page"),
            "by_api": missing,
        }

    async def _type_fields(
        self, fields: list[dict[str, Any]], values: dict[str, Any], parent: str, step_id: str | None, emit: Emit
    ) -> list[str]:
        """Text, number, date and time controls: one browser_fill_form, then one at a time if that fails."""
        todo = [f for f in fields if f.get("control") in TEXT_CONTROLS and not f.get("done") and f.get("target")]
        if not todo:
            return []
        shown = {"fields": {str(f.get("label")): values.get(str(f.get("name"))) for f in todo}}
        started = self._start(
            emit, parent, step_id, "browser_fill_form", "Type " + ", ".join(str(f.get("label")) for f in todo), shown
        )
        text, ok = await self._call(
            "browser_fill_form",
            {
                "fields": [
                    {"name": str(f.get("label")), "type": "textbox", "target": f["target"], "value": str(f.get("text"))}
                    for f in todo
                ]
            },
        )
        self._end(emit, started, ok, "done" if ok else error_text(text))
        if ok:
            return []
        failed: list[str] = []
        for f in todo:
            if not await self._act_tool(
                emit,
                parent,
                step_id,
                "browser_type",
                f"Type {f.get('label')}",
                {"target": f["target"], "text": str(f.get("text"))},
            ):
                failed.append(str(f.get("name")))
        return failed

    async def _pick_fields(
        self,
        fields: list[dict[str, Any]],
        values: dict[str, Any],
        parent: str,
        step_id: str | None,
        emit: Emit,
        cancelled: Callable[[], bool],
    ) -> list[str]:
        """Selects, comboboxes, radio cards, switches, checkboxes and tags: real clicks and keys."""
        failed: list[str] = []
        for f in fields:
            name, control, label = str(f.get("name")), f.get("control"), str(f.get("label"))
            if f.get("done") or control in TEXT_CONTROLS:
                continue
            if cancelled():
                break
            target = f.get("target")
            if control == "missing" or not target:
                failed.append(name)
                continue
            ok = True
            if control in PICK_CONTROLS:
                for pick in f.get("pick") or []:
                    ok = await self._act_tool(
                        emit, parent, step_id, "browser_click", f"Open {label}", {"target": target}
                    ) and await self._act_tool(
                        emit,
                        parent,
                        step_id,
                        "browser_click",
                        f"Choose {label}",
                        {"target": pick},
                        {"value": values.get(name)},
                    )
                    if not ok:
                        break
                if not ok or control == "multi":
                    await self._call("browser_press_key", {"key": "Escape"})
            elif control == "radio":
                for pick in f.get("pick") or []:
                    ok = await self._act_tool(
                        emit,
                        parent,
                        step_id,
                        "browser_click",
                        f"Choose {label}",
                        {"target": pick},
                        {"value": values.get(name)},
                    )
            elif control in ("switch", "checkbox"):
                if f.get("toggle"):
                    ok = await self._act_tool(
                        emit,
                        parent,
                        step_id,
                        "browser_click",
                        f"Switch {label}",
                        {"target": target},
                        {"on": values.get(name)},
                    )
            elif control == "tags":
                for tag in f.get("tags") or []:
                    ok = await self._act_tool(
                        emit,
                        parent,
                        step_id,
                        "browser_type",
                        f"Add tag to {label}",
                        {"target": target, "text": str(tag), "submit": True},
                    )
                    if not ok:
                        break
            if not ok:
                failed.append(name)
        return failed


def emit_all(emit: Emit, items: list[dict[str, Any]]) -> None:
    for item in items:
        emit(item)
