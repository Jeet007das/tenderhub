"""The browser executor: Playwright MCP drives the user's own tab (TabDriver over a BrowserPort).

FakePlaywright answers the way Playwright MCP 0.0.88 does ("### Result" sections, "- 0: (current) [title](url)" tab
lines, "### Error" on failure) and plays the TenderHub page hook (window.__tenderhubAgent) behind browser_evaluate."""

from __future__ import annotations

import json
import re
from typing import Any

from ai_service.browser_mcp import PlaywrightMcp
from ui_agent.browser import TabDriver, connect_failure, origin_of, parse_tabs, redact, sections

from .agent_kit import ScriptedModels, call, page
from .test_ui_agent_graph import TASK_PLAN, Runner, deps, logs

TAB = "tab-browser-1"
ORIGINS = ("http://localhost:5173",)
HOOK_CALL = re.compile(r"return await h\.(\w+)\((.*)\); \}$", re.S)


def result(value: Any) -> str:
    return f"### Result\n{json.dumps(value)}\n### Ran Playwright code\n```js\nawait page.evaluate('...');\n```"


class FakePage:
    """The page hook's behaviour, enough for the executor's flows."""

    def __init__(self, tab_id: str = TAB, *, missing: tuple[str, ...] = (), buttons: tuple[str, ...] = ()) -> None:
        self.tab_id = tab_id
        self.missing = set(missing)  # controls not on screen
        self.buttons = set(buttons)  # actions with a visible button
        self.values: dict[str, Any] = {}
        self.step = "basics"
        self.armed: str | None = None
        self.pressed: list[str] = []
        self.path = "/dashboard"
        self.acts: list[tuple[str, dict]] = []
        self.controls: dict[str, str] = {}  # visible name -> role, for generic clicks
        self.clicked: list[str] = []
        self.after_click: dict[str, Any] = {}  # problems the page shows after the next click
        self.console: list[str] = []  # console errors so far
        self.marks = 0

    def state(self) -> dict:
        return page(self.path, None, "Page") | {"forms": [{"id": "tender_wizard", "values": self.values, "errors": {}}]}

    def run(self, method: str, args: list[Any]) -> Any:
        if method == "act":
            name, a = args
            self.acts.append((name, a))
            if name == "navigate":
                self.path = a.get("path") or "/manage/tenders/new"
                return {"ok": True, "path": self.path, "page": self.state()}
            if name == "fill_form":
                self.values.update(a["values"])
                return {"ok": True, "set": list(a["values"]), "errors": {}, "page": self.state()}
            if name == "press":
                self.pressed.append(a["action_id"])
                return {"ok": True, "path": "/manage/tenders/abc/edit", "page": self.state()}
            return {"ok": True, "page": self.state()}
        if method == "groups":
            _, values = args
            location = [n for n in values if n in ("state_code", "district")]
            basics = [n for n in values if n not in location]
            out = [{"step": "basics", "target": None, "names": basics}] if basics else []
            if location:
                out.append({"step": "location", "target": '[data-agent-target="t1"]', "names": location})
            return {"ok": True, "current_step": self.step, "groups": out, "skipped": {}}
        if method == "targets":
            _, values = args
            fields = []
            for name, value in values.items():
                if name in self.missing:
                    fields.append({"name": name, "label": name, "control": "missing"})
                elif name == "state_code":
                    fields.append(
                        {
                            "name": name,
                            "label": "State",
                            "control": "combobox",
                            "target": '[data-agent-target="t2"]',
                            "pick": [f'[role="option"][data-agent-option="{value}"]'],
                        }
                    )
                elif name == "mse_preference":
                    fields.append({"name": name, "label": "MSE", "control": "switch", "target": "[x]", "toggle": True})
                else:
                    fields.append(
                        {
                            "name": name,
                            "label": name.title(),
                            "control": "text",
                            "target": f"[t-{name}]",
                            "text": str(value),
                        }
                    )
            return {"ok": True, "step": self.step, "fields": fields}
        if method == "settle":
            _, values = args
            done = [n for n in values if n in self.values]
            return {
                "ok": True,
                "set": done,
                "mismatched": [n for n in values if n not in self.values],
                "errors": {},
                "skipped": {},
                "page": self.state(),
            }
        if method == "armPress":
            action_id, _ = args
            self.armed = action_id
            return {"target": '[data-agent-target="t9"]' if action_id in self.buttons else None}
        if method == "pressResult":
            if self.armed is None:
                return None
            self.pressed.append(self.armed)
            self.armed = None
            return {"ok": True, "path": "/manage/tenders/abc/edit", "page": self.state()}
        if method == "mark":
            self.marks += 1
            return {"page": self.marks, "toast": 0, "api": 0, "runtime": 0}
        if method == "problems":
            found, self.after_click = self.after_click, {}
            return {"blocking": bool(found.get("fields") or found.get("states"))} | found
        if method == "page":
            return self.state()
        if method == "armClick":
            role, name, _ = args
            match = next((n for n in self.controls if n.lower() == str(name).lower()), None)
            if match is None or (role and self.controls[match] != role):
                controls = [{"role": r, "name": n} for n, r in self.controls.items()]
                return {"target": None, "error": "no_match", "message": f"No {name}", "controls": controls}
            self.armed = match
            target = f'[data-agent-target="c-{match}"]'
            return {"target": target, "clicked": {"role": self.controls[match], "name": match}, "matches": 1}
        if method in ("disarm", "driving"):
            self.armed = None if method == "disarm" else self.armed
            return None
        raise AssertionError(method)


class FakePlaywright:
    """A BrowserPort answering like Playwright MCP, with tabs and one TenderHub page."""

    def __init__(
        self,
        fake: FakePage | None = None,
        *,
        tabs: list[tuple[str, str]] | None = None,
        up: bool = True,
        down_error: str = "Playwright MCP isn't reachable.",
    ):
        self.page = fake or FakePage()
        self.tabs = (
            tabs if tabs is not None else [("Docs", "https://example.com/"), ("TenderHub", "http://localhost:5173/x")]
        )
        self.current = 0
        self.up = up
        self.down_error = down_error
        self.calls: list[tuple[str, dict]] = []
        self._connected = False

    @property
    def connected(self) -> bool:
        return self._connected

    async def call(self, tool: str, arguments: dict[str, Any], *, seconds: float = 30.0) -> tuple[str, bool]:
        self.calls.append((tool, arguments))
        if not self.up:
            return f"### Error\n{self.down_error}", False
        self._connected = True
        if tool == "browser_tabs":
            if arguments["action"] == "select":
                self.current = int(arguments["index"])
                return result(None), True
            lines = [
                f"- {i}: {'(current) ' if i == self.current else ''}[{t}]({u})" for i, (t, u) in enumerate(self.tabs)
            ]
            return "### Result\n" + "\n".join(lines), True
        on_tenderhub = origin_of(self.tabs[self.current][1]) in ORIGINS
        if tool == "browser_evaluate":
            fn = arguments["function"]
            if "tabId()" in fn:
                return result(self.page.tab_id if on_tenderhub else None), True
            if not on_tenderhub:
                return result({"__missing": True}), True
            m = HOOK_CALL.search(fn)
            assert m, fn
            return result(self.page.run(m.group(1), json.loads(f"[{m.group(2)}]"))), True
        if tool == "browser_fill_form":
            for f in arguments["fields"]:
                name = f["target"].removeprefix("[t-").removesuffix("]")
                self.page.values[name] = f["value"]
            return "### Ran Playwright code\n```js\nawait page.fill(...)\n```", True
        if tool == "browser_click":
            target = arguments["target"]
            if target.startswith('[role="option"]'):
                self.page.values["state_code"] = re.search(r'option="(\w+)"', target).group(1)  # type: ignore[union-attr]
            elif target == "[x]":
                self.page.values["mse_preference"] = True
            elif target == '[data-agent-target="t1"]':
                self.page.step = "location"
            elif target.startswith('[data-agent-target="c-'):
                self.page.clicked.append(target.removeprefix('[data-agent-target="c-').removesuffix('"]'))
            return "### Ran Playwright code", True
        if tool == "browser_console_messages":
            assert arguments == {"level": "error"}
            errors = self.page.console
            body = "\n".join(f"[ERROR] {e} @ http://localhost:5173/src/x.ts:1" for e in errors)
            return f"### Result\nTotal messages: {len(errors)} (Errors: {len(errors)}, Warnings: 0)\n\n{body}", True
        if tool in ("browser_type", "browser_press_key"):
            return "### Ran Playwright code", True
        return f"### Error\nUnexpected tool {tool}", False


def driver(port: FakePlaywright, group: str = "") -> TabDriver:
    return TabDriver(port, TAB, ORIGINS, connect_timeout=5, group=group)


def tools(port: FakePlaywright) -> list[str]:
    return [name for name, _ in port.calls]


# ---- parsing ------------------------------------------------------------------------------------------------------
def test_reads_playwright_mcp_answers():
    text = "### Result\n- 0: [Docs](https://example.com/)\n- 1: (current) [TenderHub](http://localhost:5173/a?b=1)\n"
    tabs = parse_tabs(text)
    assert [(t.index, t.current, t.title) for t in tabs] == [(0, False, "Docs"), (1, True, "TenderHub")]
    assert origin_of(tabs[1].url) == "http://localhost:5173"
    parts = sections('### Result\n{"a": 1}\n### Ran Playwright code\n```js\nx\n```')
    assert json.loads(parts["Result"]) == {"a": 1} and "Ran Playwright code" in parts
    assert sections("### Error\nError: nope")["Error"] == "Error: nope"


# ---- the tab ------------------------------------------------------------------------------------------------------
async def test_attach_finds_the_users_own_tab():
    port = FakePlaywright()
    events: list[dict] = []
    assert await driver(port).attach(events.append) is None
    assert port.current == 1  # selected the TenderHub tab whose hook reports this tab id
    assert any("connect page" in e["value"]["text"] for e in events)  # told the user how to allow it


async def test_attach_refuses_another_users_or_unshared_tab():
    port = FakePlaywright(FakePage(tab_id="someone-else"))
    assert await driver(port).attach(lambda _: None) == "tab_not_shared"
    port = FakePlaywright(tabs=[("Docs", "https://example.com/")])
    assert await driver(port).attach(lambda _: None) == "tab_not_shared"
    assert await driver(FakePlaywright(up=False)).attach(lambda _: None) == "not_connected"


async def test_attach_tells_a_missing_extension_from_a_refused_connection(caplog):
    missing = 'Error: Playwright Extension not found in "/Users/x/Chrome/Default". Install it from https://…'
    port = FakePlaywright(up=False, down_error=missing)
    with caplog.at_level("WARNING", logger="ui_agent.browser"):
        assert await driver(port).attach(lambda _: None) == "not_installed"
    assert "not_installed" in caplog.text and "Extension not found" in caplog.text
    timeout = "TimeoutError: Playwright extension did not connect within 30s. Check the extension token."
    assert await driver(FakePlaywright(up=False, down_error=timeout)).attach(lambda _: None) == "not_connected"


def test_a_logged_browser_error_never_carries_the_extension_token():
    text = "Error: failed chrome-extension://id/connect.html?mcpRelayUrl=ws%3A%2F%2Fx&token=s3cr3t-T0k3n&tabGroup=1"
    assert "s3cr3t" not in redact(text) and "token=<redacted>&tabGroup=1" in redact(text)
    assert connect_failure("### Error\nPlaywright MCP isn't reachable.") == "not_connected"


# ---- steps --------------------------------------------------------------------------------------------------------
async def test_fill_form_types_and_clicks_with_playwright():
    port = FakePlaywright()
    d = driver(port)
    events: list[dict] = []
    await d.attach(events.append)
    values = {"title": "Road works", "estimated_value": 20000000, "state_code": "MH", "mse_preference": True}
    out = await d.run(
        "fill_form",
        {"form_id": "tender_wizard", "values": values},
        label="Fill basics",
        call_id="s2-1",
        step_id="s2",
        emit=events.append,
    )
    assert out["ok"] is True and out["via"] == "playwright" and out["by_api"] == []
    assert set(out["set"]) == set(values)
    used = tools(port)
    assert "browser_fill_form" in used and used.count("browser_click") >= 3  # step, open + choose, switch
    assert not any(name == "act" for name, _ in port.page.acts)  # no in-page fallback was needed
    shown = [e for e in events if e["type"] == "TOOL_CALL_START"]
    assert {e["kind"] for e in shown} == {"browser"}
    assert any(e["label"] == "Go to the location step" for e in shown)
    assert any(e["label"] == "Choose State" for e in shown)


async def test_fill_form_falls_back_to_the_form_api_for_an_unreachable_control():
    port = FakePlaywright(FakePage(missing=("district",)))
    d = driver(port)
    events: list[dict] = []
    await d.attach(events.append)
    out = await d.run(
        "fill_form",
        {"form_id": "tender_wizard", "values": {"title": "Road works", "district": "Thane"}},
        label="Fill",
        call_id="s1-1",
        step_id="s1",
        emit=events.append,
    )
    assert out["ok"] is True and out["by_api"] == ["district"]
    assert port.page.acts == [("fill_form", {"form_id": "tender_wizard", "values": {"district": "Thane"}})]
    assert any("Playwright couldn't set district" in e["value"]["text"] for e in events if e["type"] == "CUSTOM")


async def test_press_clicks_the_real_button_and_falls_back_without_one():
    port = FakePlaywright(FakePage(buttons=("tender.save_draft",)))
    d = driver(port)
    await d.attach(lambda _: None)
    args = {"action_id": "tender.save_draft"}
    out = await d.run("press", args, label="Save draft", call_id="s3-1", step_id="s3", emit=lambda _: None)
    assert out["ok"] is True and out["clicked"] is True and port.page.pressed == ["tender.save_draft"]
    assert ("browser_click", {"target": '[data-agent-target="t9"]'}) in port.calls
    assert port.page.acts == []

    events: list[dict] = []
    out = await d.run(
        "press", {"action_id": "tender.publish"}, label="Publish", call_id="s4-1", step_id="s4", emit=events.append
    )
    assert out["ok"] is True and "clicked" not in out
    assert port.page.acts == [("press", {"action_id": "tender.publish"})]
    assert any("no button for it on screen" in e["value"]["text"] for e in events if e["type"] == "CUSTOM")


async def test_navigate_uses_tenderhubs_router():
    port = FakePlaywright()
    d = driver(port)
    await d.attach(lambda _: None)
    out = await d.run(
        "navigate", {"path": "/watchlist"}, label="Open Watchlist", call_id="s1-1", step_id="s1", emit=lambda _: None
    )
    assert out["ok"] is True and out["path"] == "/watchlist"
    assert "browser_navigate" not in tools(port)  # never a page load: the chat in the tab keeps streaming
    assert port.page.acts == [("navigate", {"path": "/watchlist"})]


async def test_a_tab_that_lost_the_hook_fails_the_step_cleanly():
    port = FakePlaywright()
    d = driver(port)
    await d.attach(lambda _: None)
    port.current = 0  # the user moved the shared tab to another site
    out = await d.run(
        "navigate", {"path": "/watchlist"}, label="Open Watchlist", call_id="s1-1", step_id="s1", emit=lambda _: None
    )
    assert out["ok"] is False and out["error"] == "hook_missing"


# ---- the graph ----------------------------------------------------------------------------------------------------
async def test_graph_runs_the_whole_plan_in_the_browser_without_pausing_for_the_tab():
    port = FakePlaywright(FakePage(buttons=("tender.save_draft", "tender.publish")))
    models = ScriptedModels(
        router=[[call("start_ui_task", goal="create")]],
        planner=[[call("submit_plan", **TASK_PLAN)], [call("submit_plan", **TASK_PLAN)]],
    )
    run = Runner()
    d = deps(models, browser=driver(port))
    events, (gate, values) = await run.start("create a draft road tender worth 2 crore and publish it", d)
    # The only pause is the approval to publish: navigate, fill and save ran in the browser.
    assert gate["kind"] == "approval" and gate["title"] == "Publish"
    assert values["via"] == "browser"
    assert [s["status"] for s in values["plan"]["steps"]] == ["done", "done", "done", "waiting"]
    assert port.page.pressed == ["tender.save_draft"]
    assert any(e["type"] == "TOOL_CALL_START" and e["kind"] == "browser" for e in events)
    assert ("info", "Working in your tab through Playwright MCP: you'll see it type and click.") in logs(events)

    events, (gate, values) = await run.resume({"decision": "approve"}, deps(models, browser=driver(port)))
    assert gate is None and values["outcome"] == "success"
    assert port.page.pressed == ["tender.save_draft", "tender.publish"]
    assert "- ✓ Publish" in values["answer"]


async def test_graph_falls_back_to_the_tab_when_playwright_isnt_connected():
    port = FakePlaywright(up=False)
    models = ScriptedModels()
    events, (gate, values) = await Runner().start("open the watchlist", deps(models, browser=driver(port)))
    assert gate["kind"] == "action" and gate["name"] == "navigate"  # the tab runs it, as without Playwright
    assert values["via"] == "app"
    assert any(level == "warning" and "couldn't connect to Chrome" in text for level, text in logs(events))


async def test_graph_names_the_tab_group_when_the_tab_isnt_shared():
    port = FakePlaywright(tabs=[("New Tab", "about:blank")])  # a token connection starts with a blank tab
    events, (gate, values) = await Runner().start(
        "open the watchlist", deps(ScriptedModels(), browser=driver(port, group="TenderHub agent"))
    )
    assert gate["kind"] == "action" and values["via"] == "app"
    warning = next(text for level, text in logs(events) if level == "warning")
    assert 'drag this tab into Chrome\'s "TenderHub agent" tab group' in warning and "ask again" in warning


# ---- the adapter --------------------------------------------------------------------------------------------------
async def test_adapter_refuses_tools_the_agent_must_not_use():
    mcp = PlaywrightMcp("http://127.0.0.1:9/mcp")
    for tool, args in (
        ("browser_navigate", {"url": "https://evil.example"}),
        ("browser_run_code_unsafe", {"code": "x"}),
        ("browser_file_upload", {}),
        ("browser_tabs", {"action": "new"}),
        ("browser_tabs", {"action": "close"}),
    ):
        text, ok = await mcp.call(tool, args)
        assert ok is False and "### Error" in text
    assert mcp._worker is None  # refused before any connection


async def test_adapter_reconnects_once_when_the_server_forgot_the_session(monkeypatch):
    """Overnight the Playwright MCP server dropped the idle session: the next call got 404 and the run fell back to
    the page. The request never ran, so the adapter now sends it again in a new session."""
    import contextlib
    from types import SimpleNamespace

    from mcp.shared.exceptions import SessionNotFoundError

    opened: list[int] = []

    class Client:
        def __init__(self, n: int) -> None:
            self.n = n

        async def call_tool(self, tool: str, arguments: dict, read_timeout_seconds: float) -> SimpleNamespace:
            if self.n == 1:
                raise SessionNotFoundError(-32600, "Session not found")
            return SimpleNamespace(
                content=[SimpleNamespace(text="### Result\n- 0: (current) [T](http://x/)")], is_error=False
            )

    @contextlib.asynccontextmanager
    async def session(self):
        opened.append(len(opened) + 1)
        yield Client(len(opened))

    monkeypatch.setattr(PlaywrightMcp, "_session", session)
    mcp = PlaywrightMcp("http://127.0.0.1:9/mcp")
    text, ok = await mcp.call("browser_tabs", {"action": "list"}, seconds=5)
    assert ok is True and "[T](http://x/)" in text
    assert opened == [1, 2] and mcp.connected is True
    await mcp.aclose()


async def test_adapter_gives_up_when_every_new_session_is_lost_too(monkeypatch):
    import contextlib

    from mcp.shared.exceptions import SessionNotFoundError

    class Client:
        async def call_tool(self, tool: str, arguments: dict, read_timeout_seconds: float) -> None:
            raise SessionNotFoundError(-32600, "Session not found")

    @contextlib.asynccontextmanager
    async def session(self):
        yield Client()

    monkeypatch.setattr(PlaywrightMcp, "_session", session)
    mcp = PlaywrightMcp("http://127.0.0.1:9/mcp")
    text, ok = await mcp.call("browser_tabs", {"action": "list"}, seconds=5)
    assert ok is False and "lost the session" in text
    await mcp.aclose()


async def test_adapter_reports_an_unreachable_server():
    mcp = PlaywrightMcp("http://127.0.0.1:9/mcp")
    text, ok = await mcp.call("browser_tabs", {"action": "list"}, seconds=5)
    assert ok is False and "### Error" in text and mcp.connected is False
    await mcp.aclose()


async def test_click_finds_the_control_by_name_and_playwright_clicks_it():
    fake = FakePage()
    fake.controls = {"Documents (3)": "tab", "Overview": "tab"}
    port = FakePlaywright(fake)
    d = driver(port)
    await d.attach(lambda _: None)
    events: list[dict] = []
    args = {"name": "Documents (3)", "role": "tab"}
    out = await d.run("click", args, label="Documents tab", call_id="s1-1", step_id="s1", emit=events.append)
    assert out["ok"] is True and out["clicked"] == {"role": "tab", "name": "Documents (3)"}
    assert fake.clicked == ["Documents (3)"] and out["via"] == "playwright"
    assert "browser_click" in tools(port) and fake.marks == 1
    assert out["problems"]["blocking"] is False  # read after the click, from the mark


async def test_click_on_a_missing_control_lists_what_is_there():
    fake = FakePage()
    fake.controls = {"Overview": "tab"}
    port = FakePlaywright(fake)
    d = driver(port)
    await d.attach(lambda _: None)
    out = await d.run("click", {"name": "Bids"}, label="Bids", call_id="s1-1", step_id="s1", emit=lambda _: None)
    assert out["ok"] is False and out["error"] == "no_match"
    assert out["controls"] == [{"role": "tab", "name": "Overview"}]
    assert "browser_click" not in tools(port)


async def test_a_failed_step_brings_new_console_errors_and_page_problems():
    fake = FakePage(buttons=("tender.save_draft",))
    fake.console = ["old error"]
    port = FakePlaywright(fake)
    d = driver(port)
    await d.attach(lambda _: None)
    original = fake.run

    def failing(method: str, args: list) -> Any:
        if method == "pressResult":
            fake.console.append("TypeError: x is undefined (Bearer abc.def)")
            fake.after_click = {"fields": [{"name": "title", "label": "Title", "message": "Required"}]}
            return {"ok": False, "error": "action_failed", "message": "The draft wasn't saved."}
        return original(method, args)

    fake.run = failing  # type: ignore[method-assign]
    args = {"action_id": "tender.save_draft", "args": {}}
    out = await d.run("press", args, label="Save draft", call_id="s2-1", step_id="s2", emit=lambda _: None)
    assert out["ok"] is False and out["problems"]["blocking"] is True
    assert out["console"] == [
        "[ERROR] TypeError: x is undefined (Bearer <redacted>) @ http://localhost:5173/src/x.ts:1"
    ]
    assert "Console: [ERROR] TypeError" in out["message"] and "abc.def" not in out["message"]
