"""The agent brain as a LangGraph graph.

guard → route ─┬─ answer (plain question: the host's normal RAG answer)
               ├─ next (fast path / go_to: one navigate step)
               └─ plan ─ ask? ─ next → approve? → dispatch ─┬─ drive (Playwright MCP acts in the user's tab) ─┬─ verify
                                                             └─ wait (the tab runs the app action itself) ───┘
               verify ─ heal? ─ next … → report

Two executors. With a browser port (TenderHub: Playwright MCP attached to the admin's own Chrome tab), `drive` types,
clicks and moves the page through Playwright while the run streams on (browser.py). Without one, or when the user's
tab isn't shared with Playwright, `wait` pauses the graph with interrupt() and the run resumes when the chat posts the
action's result. The executor is chosen once per run, at the first action. Approvals and questions pause with
interrupt() too, so a run can wait minutes or hours (Postgres checkpoints). Per-run objects that must never be stored
(the user's access token inside the data port, the browser driver, callbacks) travel in LangGraph's runtime context,
not in the state.
"""

from __future__ import annotations

import contextlib
import json
import logging
import time
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from typing import Any, TypedDict

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import interrupt

from . import events as ev
from .browser import TabDriver
from .budget import Budget, Meter
from .contracts import AppManifest, PageState
from .fastpath import match_route, wants_ui
from .guards import InjectionGuard
from .outcomes import closest_control, details_question, field_problems, missing_details, stopping_problems
from .planner import (
    FIX_VALUES,
    GO_TO,
    JUST_ANSWER,
    START_TASK,
    SUBMIT_PLAN,
    Checked,
    check_plan,
    healer_system,
    navigate_step,
    plan_feedback,
    planner_system,
    problems_brief,
    public_plan,
    router_system,
)
from .policy import Policy
from .ports import Actor, AnswerPort, Call, Calls, DataPort, ModelPort, Msg, Reasoning, Role, Text, Tool, Usage

log = logging.getLogger("ui_agent.graph")
ROUTER_DATA_TOOLS = ("list_states", "list_domains")
MAX_HEALS = 2
MAX_ASKS = 3  # questions to the user in one run before the agent stops and reports instead


@dataclass(slots=True)
class RunDeps:
    """Runtime-only dependencies of one run (never checkpointed)."""

    actor: Actor
    models: ModelPort
    data: Callable[[], AbstractAsyncContextManager[DataPort]]
    answer: AnswerPort
    policy: Policy
    guard: InjectionGuard
    prices: dict[str, tuple[float, float]]
    budget: Budget
    spent_today_usd: float = 0.0
    memories: list[str] = field(default_factory=list)
    history: list[dict[str, str]] = field(default_factory=list)
    cancelled: Callable[[], bool] = lambda: False
    max_tool_rounds: int = 4
    browser: TabDriver | None = None  # None: every action runs in the tab (app actions)
    planner_max_tokens: int = 8000


class AgentState(TypedDict, total=False):
    message: str
    page: dict[str, Any]
    app: dict[str, Any]
    route: str
    goal: str
    plan: dict[str, Any] | None
    cursor: int
    answers: list[str]
    heals: dict[str, int]
    asks: int
    pending: dict[str, Any] | None
    last_call: str | None
    result: dict[str, Any] | None
    gate: dict[str, Any] | None
    outcome: str | None
    failure: str | None
    answer: str
    cost: dict[str, Any]
    actions: int
    seq: int
    via: str  # "browser" (Playwright) or "app" (the tab runs actions), fixed at the run's first action
    next: str


class BudgetExceeded(Exception):
    pass


# ---- helpers ------------------------------------------------------------------------------------------------------
def emit(*items: dict[str, Any]) -> None:
    writer = get_stream_writer()
    for item in items:
        writer(item)


def think(text: str) -> None:
    if text.strip():
        emit(ev.event(ev.REASONING, delta=text.strip() + "\n", source="agent"))


def snapshot(state: AgentState, plan: dict[str, Any] | None = None, cost: dict[str, Any] | None = None) -> None:
    emit(
        ev.event(
            ev.STATE_SNAPSHOT,
            plan=public_plan(plan if plan is not None else state.get("plan")),
            cost=cost if cost is not None else state.get("cost") or Meter({}).snapshot(),
        )
    )


def app_of(state: AgentState) -> AppManifest:
    return AppManifest.model_validate(state.get("app") or {})


def page_of(state: AgentState) -> PageState:
    return PageState.model_validate(state.get("page") or {})


def current(state: AgentState) -> tuple[dict[str, Any], list[dict[str, Any]], int]:
    plan = state.get("plan") or {"steps": []}
    cursor = state.get("cursor", 0)
    return plan, plan.get("steps", []), cursor


async def model_turn(
    deps: RunDeps,
    role: Role,
    *,
    system: str,
    messages: list[Msg],
    tools: list[Tool] | None,
    meter: Meter,
    reasoning: bool = False,
    max_tokens: int = 2500,
) -> tuple[str, list[Call]]:
    """One model call: streams any reasoning summary to the user's log and charges the run's meter."""
    if meter.usd >= deps.budget.run_usd:
        raise BudgetExceeded(f"This run reached its ${deps.budget.run_usd:.2f} limit.")
    if deps.spent_today_usd + meter.usd >= deps.budget.day_usd:
        raise BudgetExceeded(f"Today's ${deps.budget.day_usd:.2f} agent budget is used up.")
    text: list[str] = []
    calls: list[Call] = []
    async for item in deps.models.stream(
        role, system=system, messages=messages, tools=tools, max_tokens=max_tokens, reasoning_summary=reasoning
    ):
        if isinstance(item, Reasoning):
            emit(ev.event(ev.REASONING, delta=item.text, source="model"))
        elif isinstance(item, Text):
            text.append(item.text)
        elif isinstance(item, Calls):
            calls = list(item.calls)
        elif isinstance(item, Usage):
            meter.add(item.model, item.input_tokens, item.output_tokens)
    return "".join(text), calls


async def run_data_call(deps: RunDeps, box: DataPort, call: Call) -> str:
    """A read-only lookup. Its result is untrusted: screened, wrapped, and shown in the activity log."""
    emit(*ev.tool_call(call.id, call.name, "data", call.name.replace("_", " "), call.arguments))
    started = time.perf_counter()
    if call.name not in {t.name for t in box.tools}:
        result, ok = "This lookup isn't available.", False
    else:
        try:
            result, ok = await box.call(call.name, call.arguments)
        except Exception as exc:
            result, ok = f"The lookup failed ({type(exc).__name__}).", False
    duration = int((time.perf_counter() - started) * 1000)
    screened, flagged = await deps.guard.screen(result)
    if flagged:
        emit(ev.log("warning", f"A {call.name} result contained text that looked like instructions; it was removed."))
    emit(ev.tool_result(call.id, ok, screened[:600], duration))
    return f'<tool_result name="{call.name}">\n{screened[:8000]}\n</tool_result>'


# ---- graph --------------------------------------------------------------------------------------------------------
def build_graph(checkpointer: Any) -> Any:
    async def guard(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        emit(ev.event(ev.STEP_STARTED, step_name="guard", label="Safety checks"))
        verdict = await deps.guard.check(state["message"])
        if verdict.attack:
            log.info("message refused by guard: rules=%s score=%s", ",".join(verdict.rules), verdict.score)
            emit(
                ev.log(
                    "blocked",
                    "The message looked like an attempt to change the agent's rules or contact "
                    "someone, so nothing was done.",
                )
            )
            emit(ev.event(ev.STEP_FINISHED, step_name="guard", label="Safety checks", status="failed"))
            return {"outcome": "blocked", "failure": "guard", "next": "report"}
        if deps.spent_today_usd >= deps.budget.day_usd:
            emit(ev.log("blocked", f"Today's ${deps.budget.day_usd:.2f} agent budget is used up."))
            return {"outcome": "blocked", "failure": "budget", "next": "report"}
        emit(ev.event(ev.STEP_FINISHED, step_name="guard", label="Safety checks", status="ok"))
        return {"next": "route", "cost": Meter(deps.prices).snapshot(), "actions": 0, "seq": 0, "heals": {}}

    async def route(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        app, page, message = app_of(state), page_of(state), state["message"]
        emit(ev.event(ev.STEP_STARTED, step_name="route", label="Understanding the request"))
        fast = match_route(message, app.routes)
        if fast is not None:
            step, _ = navigate_step(app, deps.policy, fast.id, {}, {}, f"Open {fast.title}", "You named this page.")
            if step is not None and step["risk"] != "blocked":
                think(f"You asked for a page by name, so I'm opening {fast.title} directly (no model needed).")
                plan = {"summary": f"Open {fast.title}", "steps": [step | {"id": "s1", "status": "pending"}]}
                snapshot(state, plan)
                emit(ev.event(ev.STEP_FINISHED, step_name="route", label="Understanding the request", status="ok"))
                return {"route": "fast", "plan": plan, "cursor": 0, "next": "next"}
        if not wants_ui(message):
            think("This is a question, so I'll answer it without changing the screen.")
            emit(ev.event(ev.STEP_FINISHED, step_name="route", label="Understanding the request", status="ok"))
            return {"route": "answer", "next": "answer"}
        meter = Meter.restore(deps.prices, state.get("cost"))
        system = router_system(deps.actor, app, page, deps.memories)
        messages = [Msg("user", message)]
        decision: Call | None = None
        try:
            async with deps.data() as box:
                lookups = [t for t in box.tools if t.name in ROUTER_DATA_TOOLS]
                for _ in range(3):
                    _, calls = await model_turn(
                        deps,
                        "router",
                        system=system,
                        messages=messages,
                        tools=[GO_TO, START_TASK, JUST_ANSWER, *lookups],
                        meter=meter,
                        max_tokens=800,
                    )
                    decision = next((c for c in calls if c.name in ("go_to", "start_ui_task", "just_answer")), None)
                    if decision or not calls:
                        break
                    messages.append(Msg("assistant", "", calls=calls))
                    for call in calls:
                        messages.append(
                            Msg("tool", await run_data_call(deps, box, call), call_id=call.id, name=call.name)
                        )
        except BudgetExceeded as exc:
            emit(ev.log("blocked", str(exc)))
            return {"outcome": "blocked", "failure": "budget", "cost": meter.snapshot(), "next": "report"}
        cost = meter.snapshot()
        snapshot(state, cost=cost)
        emit(ev.event(ev.STEP_FINISHED, step_name="route", label="Understanding the request", status="ok"))
        if decision is None or decision.name == "just_answer":
            think(
                str(
                    (decision.arguments if decision else {}).get("reason")
                    or "This needs an answer, not a change on screen."
                )
            )
            return {"route": "answer", "cost": cost, "next": "answer"}
        if decision.name == "go_to":
            args = decision.arguments
            step, problem = navigate_step(
                app,
                deps.policy,
                str(args.get("route_id") or ""),
                args.get("params"),
                args.get("query"),
                "",
                str(args.get("reason") or ""),
            )
            if step is not None:
                think(str(args.get("reason") or ""))
                plan = {"summary": step["label"], "steps": [step | {"id": "s1", "status": "pending"}]}
                snapshot(state, plan, cost)
                return {"route": "go_to", "plan": plan, "cursor": 0, "cost": cost, "next": "next"}
            emit(ev.log("info", f"Handing over to the planner ({problem})."))
        goal = str(decision.arguments.get("goal") or message) if decision.name == "start_ui_task" else message
        return {"route": "task", "goal": goal, "cost": cost, "next": "plan"}

    async def answer(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        meter = Meter.restore(deps.prices, state.get("cost"))
        parts: list[str] = []
        emit(ev.event(ev.TEXT_START, role="assistant"))
        async for kind, data in deps.answer.stream(state["message"]):
            if kind == "token":
                parts.append(str(data))
                emit(ev.event(ev.TEXT_CONTENT, delta=str(data)))
            elif kind == "citations":
                emit(ev.event(ev.CUSTOM, name="citations", value={"items": data}))
            elif kind == "ui" and isinstance(data, dict):
                emit(ev.event(ev.CUSTOM, name="ui", value={"item": data}))
            elif kind == "usage" and isinstance(data, dict):
                meter.add(
                    str(data.get("model") or ""),
                    int(data.get("input_tokens") or 0),
                    int(data.get("output_tokens") or 0),
                )
        emit(ev.event(ev.TEXT_END))
        cost = meter.snapshot()
        snapshot(state, cost=cost)
        return {"answer": "".join(parts).strip(), "outcome": "success", "cost": cost, "next": "end"}

    async def plan(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        app, page = app_of(state), page_of(state)
        emit(ev.event(ev.STEP_STARTED, step_name="plan", label="Planning"))
        meter = Meter.restore(deps.prices, state.get("cost"))
        system = planner_system(deps.actor, app, page, deps.policy, deps.memories, deps.history)
        request = state["message"]
        if state.get("answers"):
            request += "\n\nYour earlier questions were answered:\n" + "\n".join(f"- {a}" for a in state["answers"])
        messages = [Msg("user", request)]
        raw: dict[str, Any] | None = None
        checked: Checked | None = None
        corrected = False
        try:
            async with deps.data() as box:
                tools = [*box.tools, SUBMIT_PLAN]
                rounds = deps.max_tool_rounds + 1
                round_no = 0
                while round_no < rounds:
                    if deps.cancelled():
                        return {"outcome": "cancelled", "next": "report"}
                    offer = tools if round_no < deps.max_tool_rounds else [SUBMIT_PLAN]
                    round_no += 1
                    _, calls = await model_turn(
                        deps,
                        "planner",
                        system=system,
                        messages=messages,
                        tools=offer,
                        meter=meter,
                        reasoning=True,
                        max_tokens=deps.planner_max_tokens,
                    )
                    submit = next((c for c in calls if c.name == "submit_plan"), None)
                    if submit is not None:
                        raw = submit.arguments
                        checked = check_plan(raw, app, deps.policy, page)
                        if checked.fixable and not corrected:
                            # One chance to fix steps the manifest doesn't allow, instead of dropping them.
                            corrected = True
                            rounds += 1
                            emit(ev.log("info", "Correcting the plan: " + "; ".join(checked.problems[:3]) + "."))
                            messages.append(Msg("assistant", "", calls=[submit]))
                            messages.append(
                                Msg(
                                    "tool",
                                    plan_feedback(checked.problems),
                                    call_id=submit.id,
                                    name=submit.name,
                                )
                            )
                            continue
                        break
                    if not calls:
                        messages.append(Msg("user", "Call submit_plan now with the plan."))
                        continue
                    messages.append(Msg("assistant", "", calls=calls))
                    for call in calls:
                        messages.append(
                            Msg("tool", await run_data_call(deps, box, call), call_id=call.id, name=call.name)
                        )
                    snapshot(state, cost=meter.snapshot())
        except BudgetExceeded as exc:
            emit(ev.log("blocked", str(exc)))
            return {"outcome": "blocked", "failure": "budget", "cost": meter.snapshot(), "next": "report"}
        cost = meter.snapshot()
        if raw is None:
            emit(ev.log("warning", "The planner didn't return a plan."))
            return {"outcome": "failed", "failure": "no_plan", "cost": cost, "next": "report"}
        think(str(raw.get("reasoning") or ""))
        checked = checked or check_plan(raw, app, deps.policy, page)
        for problem in checked.problems[:5]:
            emit(ev.log("warning", f"Left out a step: {problem}."))
        questions = [str(q).strip()[:300] for q in (raw.get("questions") or []) if str(q).strip()][:8]
        new_plan = {"summary": str(raw.get("summary") or "")[:300], "steps": checked.steps}
        snapshot(state, new_plan, cost)
        emit(ev.event(ev.STEP_FINISHED, step_name="plan", label="Planning", status="ok"))
        if questions and not checked.steps:
            seq = state.get("seq", 0) + 1
            text = questions[0] if len(questions) == 1 else "\n".join(f"- {q}" for q in questions)
            gate = {"kind": "question", "id": f"q{seq}", "text": text}
            return {"plan": new_plan, "gate": gate, "seq": seq, "cost": cost, "next": "ask"}
        if not checked.steps:
            return {"plan": new_plan, "outcome": "success", "cost": cost, "next": "report"}
        return {"plan": new_plan, "cursor": 0, "cost": cost, "next": "next"}

    async def ask(state: AgentState) -> AgentState:
        gate = state["gate"] or {}
        reply = interrupt({"kind": "question", "id": gate.get("id"), "text": gate.get("text", "")})
        text = str((reply or {}).get("text") or "").strip() if isinstance(reply, dict) else str(reply or "")
        asked = " ".join(str(gate.get("text") or "").split())[:600]
        answer = f"(You asked: {asked}) {text[:1000]}" if asked else text[:1000]
        return {"answers": [*state.get("answers", []), answer], "gate": None, "next": "plan"}

    async def next_step(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        plan, steps, cursor = current(state)
        if deps.cancelled():
            return {"outcome": "cancelled", "next": "report"}
        if cursor >= len(steps):
            return {"next": "report"}
        step = steps[cursor]
        if step["risk"] == "blocked":
            step["status"] = "failed"
            what = (
                "message other people"
                if step["action"] == "press" and deps.policy.is_communication(str(step["args"].get("action_id")))
                else "do that"
            )
            emit(ev.log("blocked", f"Stopped: the agent isn't allowed to {what} ({step['label']}).", step["id"]))
            snapshot(state, plan)
            return {"plan": plan, "outcome": "blocked", "failure": "policy", "next": "report"}
        if state.get("actions", 0) >= deps.budget.max_actions:
            emit(ev.log("blocked", f"Stopped after {deps.budget.max_actions} actions (the per-run limit)."))
            return {"outcome": "failed", "failure": "max_actions", "next": "report"}
        if step["risk"] == "high" and not step.get("approved"):
            seq = state.get("seq", 0) + 1
            step["status"] = "waiting"
            values = [v for s in steps for v in s.get("values", [])]
            gate = {
                "kind": "approval",
                "id": f"a{seq}",
                "step_id": step["id"],
                "title": step["label"],
                "summary": step.get("reason") or plan.get("summary", ""),
                "risk": "high",
                "values": values[-40:],
            }
            snapshot(state, plan)
            return {"plan": plan, "gate": gate, "seq": seq, "next": "approve"}
        return {"next": "dispatch"}

    async def approve(state: AgentState) -> AgentState:
        gate = state["gate"] or {}
        reply = interrupt(
            {k: gate.get(k) for k in ("kind", "id", "step_id", "title", "summary", "risk", "values")}
            | {"kind": "approval"}
        )
        decision = str((reply or {}).get("decision") or "reject") if isinstance(reply, dict) else "reject"
        plan, steps, cursor = current(state)
        step = steps[cursor]
        if decision == "approve":
            step["approved"] = True
            if gate.get("leave"):
                step["args"] = step["args"] | {"force": True}
            emit(ev.log("info", f"You approved: {gate.get('title')}.", step["id"]))
            return {"plan": plan, "gate": None, "next": "dispatch"}
        step["status"] = "skipped"
        emit(ev.log("info", f"You declined: {gate.get('title')}. I stopped there.", step["id"]))
        snapshot(state, plan)
        return {
            "plan": plan,
            "gate": None,
            "cursor": len(steps),
            "outcome": "success",
            "failure": "declined",
            "next": "report",
        }

    async def dispatch(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        plan, steps, cursor = current(state)
        step = steps[cursor]
        seq = state.get("seq", 0) + 1
        call_id = f"{step['id']}-{seq}"
        via = state.get("via") or await choose_executor(deps)
        step["status"] = "running"
        snapshot(state, plan)
        shown = step["args"]
        if step["action"] == "fill_form":
            shown = {
                "form_id": step["args"]["form_id"],
                "values": {v["field"]: v["value"] for v in step.get("values", [])},
            }
        emit(*ev.tool_call(call_id, step["action"], via, step["label"], shown, step["id"]))
        args = {k: v for k, v in step["args"].items()}
        pending = {"id": call_id, "name": step["action"], "args": args, "step_id": step["id"]}
        return {
            "plan": plan,
            "pending": pending,
            "last_call": call_id,
            "seq": seq,
            "via": via,
            "actions": state.get("actions", 0) + 1,
            "next": "drive" if via == "browser" else "wait",
        }

    async def drive(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        """Playwright carries out the step in the user's tab; no pause, the run streams on."""
        deps = runtime.context
        pending = state["pending"] or {}
        _, steps, cursor = current(state)
        step = steps[cursor]
        reason = await deps.browser.ensure(emit) if deps.browser is not None else "not_connected"
        if reason is not None:
            # Nothing was done in the browser yet, so the tab can safely take this and later steps over.
            emit(ev.log("warning", _fallback_text(reason, deps.browser.group if deps.browser else ""), step["id"]))
            return {"via": "app", "next": "wait"}
        assert deps.browser is not None
        result = await deps.browser.run(
            str(pending.get("name")),
            dict(pending.get("args") or {}),
            label=step["label"],
            call_id=str(pending.get("id")),
            step_id=step["id"],
            emit=emit,
            cancelled=deps.cancelled,
        )
        return {"result": result, "pending": None, "next": "verify"}

    async def wait(state: AgentState) -> AgentState:
        pending = state["pending"] or {}
        reply = interrupt({"kind": "action"} | pending)
        result = reply if isinstance(reply, dict) else {"ok": False, "error": "bad_result"}
        return {"result": result, "pending": None, "next": "verify"}

    async def verify(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        plan, steps, cursor = current(state)
        step = steps[cursor]
        result = state.get("result") or {}
        page = state.get("page") or {}
        if isinstance(result.get("page"), dict):
            with contextlib.suppress(ValueError):
                page = PageState.model_validate(result["page"]).model_dump()
        ok = bool(result.get("ok"))
        errors = {str(k): str(v)[:200] for k, v in (result.get("errors") or {}).items()} if ok else {}
        emit(
            ev.tool_result(
                state.get("last_call") or step["id"],
                ok and not errors,
                _result_text(step, result),
                result.get("duration_ms"),
            )
        )
        update: AgentState = {"page": page, "plan": plan}
        if ok and step["action"] == "fill_form" and errors:
            heals = dict(state.get("heals") or {})
            if heals.get(step["id"], 0) < MAX_HEALS:
                heals[step["id"]] = heals.get(step["id"], 0) + 1
                emit(
                    ev.log(
                        "warning",
                        "The form rejected: " + "; ".join(f"{k}: {v}" for k, v in list(errors.items())[:5]),
                        step["id"],
                    )
                )
                return update | {"heals": heals, "result": result, "next": "heal"}
            step["status"] = "failed"
            snapshot(state, plan)
            return update | {
                "outcome": "failed",
                "failure": "form_errors: " + "; ".join(f"{k}: {v}" for k, v in errors.items()),
                "next": "report",
            }
        problems = result.get("problems")
        if ok and (stopping := stopping_problems(step["action"], problems)):
            # The action ran, but the page shows it didn't work (a failed save, an error page, an error toast).
            for line in stopping[:3]:
                emit(ev.log("warning", f"The page shows a problem: {line}.", step["id"]))
            ok, result = False, result | {"error": "page_problem", "message": "; ".join(stopping)}
        elif ok and field_problems(step["action"], problems):
            ok, result = False, result | {"error": "field_errors", "message": "The page shows field errors."}
        elif isinstance(problems, dict) and problems.get("runtime"):
            emit(ev.log("warning", "The page logged a script error: " + str(problems["runtime"][0])[:200], step["id"]))
        if ok:
            step["status"] = "done"
            emit(ev.log("check", _check_text(step, result, page), step["id"]))
            snapshot(state, plan)
            return update | {"cursor": cursor + 1, "next": "next"}
        error = str(result.get("error") or "failed")
        if error == "no_match" and step["action"] == "click":
            heals = dict(state.get("heals") or {})
            tried = {str(n).lower() for n in step.get("tried", [step["args"].get("name")])}
            near = closest_control(str(step["args"].get("name") or ""), result.get("controls"), tried)
            if near is not None and heals.get(step["id"], 0) < MAX_HEALS:
                heals[step["id"]] = heals.get(step["id"], 0) + 1
                name = str(near["name"])[:120]
                href = near.get("href")
                risk = deps.policy.click_risk(name, str(href) if href else None)
                if risk in ("low", "none"):
                    emit(
                        ev.log(
                            "info", f'No control is named "{step["args"].get("name")}"; trying "{name}".', step["id"]
                        )
                    )
                    step["tried"] = [*tried, name.lower()]
                    step["args"] = {k: v for k, v in step["args"].items() if k != "nth"} | {
                        "name": name,
                        "role": str(near.get("role") or "button"),
                    }
                    step["status"] = "pending"
                    snapshot(state, plan)
                    return update | {"heals": heals, "next": "dispatch"}
        lines = missing_details(app_of(state), result)
        if lines and state.get("asks", 0) < MAX_ASKS:
            seq = state.get("seq", 0) + 1
            step["status"] = "failed"
            message = str(result.get("message") or "").strip()
            question: dict[str, Any] = {"kind": "question", "id": f"q{seq}", "text": details_question(lines, message)}
            many = "s" if len(lines) != 1 else ""
            emit(ev.log("info", f"Asking you for {len(lines)} missing detail{many}.", step["id"]))
            snapshot(state, plan)
            return update | {"gate": question, "seq": seq, "asks": state.get("asks", 0) + 1, "next": "ask"}
        if error == "unsaved_changes" and step["action"] == "navigate" and not step["args"].get("force"):
            seq = state.get("seq", 0) + 1
            step["status"] = "waiting"
            gate = {
                "kind": "approval",
                "id": f"a{seq}",
                "step_id": step["id"],
                "leave": True,
                "risk": "high",
                "title": f"Leave {page.get('title') or 'this page'}?",
                "summary": "This page has unsaved changes. Leaving now loses them.",
                "values": [],
            }
            snapshot(state, plan)
            return update | {"gate": gate, "seq": seq, "next": "approve"}
        step["status"] = "failed"
        snapshot(state, plan)
        message = str(result.get("message") or "")[:200]
        if error == "no_match" and isinstance(result.get("controls"), list):
            names = [str(c.get("name")) for c in result["controls"] if isinstance(c, dict) and c.get("name")]
            if names:
                message += " On screen: " + ", ".join(names[:12]) + "."
        elif isinstance(problems, dict) and error != "page_problem":
            brief = problems_brief(problems)
            if brief:
                message += " The page shows: " + "; ".join(brief[:3]) + "."
        return update | {
            "outcome": "failed",
            "failure": f"{error}{': ' + message if message else ''}",
            "next": "report",
        }

    async def heal(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        deps = runtime.context
        plan, steps, cursor = current(state)
        step = steps[cursor]
        app = app_of(state)
        form = next((f for f in app.forms if f.id == step["args"].get("form_id")), None)
        errors = (state.get("result") or {}).get("errors") or {}
        meter = Meter.restore(deps.prices, state.get("cost"))
        prompt = json.dumps({"values": step["args"].get("values"), "errors": errors}, ensure_ascii=False, default=str)
        try:
            _, calls = await model_turn(
                deps,
                "healer",
                system=healer_system(form, deps.policy),
                messages=[Msg("user", prompt[:6000])],
                tools=[FIX_VALUES],
                meter=meter,
                max_tokens=1200,
            )
        except BudgetExceeded as exc:
            emit(ev.log("blocked", str(exc)))
            return {"outcome": "blocked", "failure": "budget", "cost": meter.snapshot(), "next": "report"}
        cost = meter.snapshot()
        fix = next((c.arguments for c in calls if c.name == "fix_values"), None) or {}
        known = {f.name: f for f in (form.fields if form else [])}
        fixed = {
            str(v.get("field")): v.get("value")
            for v in fix.get("values") or []
            if isinstance(v, dict) and str(v.get("field")) in known and deps.policy.field_allowed(str(v.get("field")))
        }
        if fix.get("give_up") or not fixed:
            step["status"] = "failed"
            question = str(fix.get("question") or "").strip()
            snapshot(state, plan, cost)
            lines = missing_details(app, {"errors": errors})
            if lines and state.get("asks", 0) < MAX_ASKS:
                seq = state.get("seq", 0) + 1
                gate = {"kind": "question", "id": f"q{seq}", "text": details_question(lines, question)}
                return {
                    "plan": plan,
                    "cost": cost,
                    "gate": gate,
                    "seq": seq,
                    "asks": state.get("asks", 0) + 1,
                    "next": "ask",
                }
            failure = "form_errors: " + "; ".join(f"{k}: {v}" for k, v in errors.items())
            return {
                "plan": plan,
                "cost": cost,
                "outcome": "failed",
                "failure": failure + (f" — {question}" if question else ""),
                "next": "report",
            }
        think("Fixing " + ", ".join(fixed) + " to satisfy the form's checks.")
        step["args"] = step["args"] | {"values": fixed}
        by_field = {v["field"]: v for v in step.get("values", [])}
        for name, value in fixed.items():
            by_field[name] = {"field": name, "label": known[name].label or name, "value": value, "source": "calculated"}
        step["values"] = list(by_field.values())
        return {"plan": plan, "cost": cost, "next": "dispatch"}

    async def report(state: AgentState, runtime: Runtime[RunDeps]) -> AgentState:
        text = compose_report(state)
        emit(ev.event(ev.STEP_STARTED, step_name="report", label="Summing up"))
        emit(ev.event(ev.TEXT_START, role="assistant"), ev.event(ev.TEXT_CONTENT, delta=text), ev.event(ev.TEXT_END))
        emit(ev.event(ev.STEP_FINISHED, step_name="report", label="Summing up", status="ok"))
        return {"answer": text, "outcome": state.get("outcome") or "success", "next": "end"}

    graph = StateGraph(AgentState, context_schema=RunDeps)
    for name, fn in {
        "guard": guard,
        "route": route,
        "answer": answer,
        "plan": plan,
        "ask": ask,
        "next": next_step,
        "approve": approve,
        "dispatch": dispatch,
        "drive": drive,
        "wait": wait,
        "verify": verify,
        "heal": heal,
        "report": report,
    }.items():
        graph.add_node(name, fn)  # type: ignore[call-overload]
    graph.add_edge(START, "guard")
    targets = {
        n: n
        for n in (
            "route",
            "answer",
            "plan",
            "ask",
            "next",
            "approve",
            "dispatch",
            "drive",
            "wait",
            "verify",
            "heal",
            "report",
        )
    }
    for name in ("guard", "route", "plan", "ask", "next", "approve", "dispatch", "drive", "wait", "verify", "heal"):
        graph.add_conditional_edges(name, lambda s: s.get("next") or "report", targets)  # type: ignore[arg-type]
    graph.add_edge("answer", END)
    graph.add_edge("report", END)
    return graph.compile(checkpointer=checkpointer)


async def choose_executor(deps: RunDeps) -> str:
    """At the run's first action: Playwright in the user's own tab when it's connected and shared, else the tab."""
    if deps.browser is None:
        return "app"
    reason = await deps.browser.attach(emit)
    if reason is None:
        emit(ev.log("info", "Working in your tab through Playwright MCP: you'll see it type and click."))
        return "browser"
    emit(ev.log("warning", _fallback_text(reason, deps.browser.group)))
    return "app"


def _fallback_text(reason: str, group: str = "") -> str:
    fallback = "so the page carries out the steps itself this time."
    if reason == "tab_not_shared":
        share = (
            f'drag this tab into Chrome\'s "{group}" tab group (or right-click the tab, then Add tab to group, '
            f'then "{group}")'
            if group
            else "share this tab with the Playwright Extension (its icon in Chrome)"
        )
        return (
            f"Playwright MCP is connected, but this tab isn't one it may control, {fallback} To have Playwright "
            f"drive it, {share} and ask again."
        )
    if reason == "not_installed":
        return (
            "Playwright MCP can't find the Playwright Extension in this Chrome profile, "
            f"{fallback} Install the extension from the Chrome Web Store, then ask again."
        )
    return (
        "Playwright MCP couldn't connect to Chrome (is the Playwright Extension installed and the connection "
        f"allowed?), {fallback}"
    )


def _result_text(step: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    keep = {
        k: result.get(k)
        for k in ("ok", "error", "message", "path", "set", "errors", "skipped", "detail", "via", "by_api", "clicked")
        if result.get(k) not in (None, [], {})
    }
    return keep


def _check_text(step: dict[str, Any], result: dict[str, Any], page: dict[str, Any]) -> str:
    if step["action"] == "navigate":
        data = page.get("data") or {}
        extra = f" · {data['total']} results" if isinstance(data, dict) and isinstance(data.get("total"), int) else ""
        return f"Now on {page.get('title') or result.get('path') or 'the page'}{extra}."
    if step["action"] == "fill_form":
        count = len(result.get("set") or [])
        skipped = result.get("skipped") or {}
        tail = f" ({len(skipped)} skipped)" if skipped else ""
        return f"Set {count} field{'s' if count != 1 else ''}; the form shows no errors{tail}."
    if step["action"] == "press":
        return f"{step['label']}: done" + (f" → {result['path']}" if result.get("path") else ".")
    if step["action"] == "click":
        clicked: dict[str, Any] = result["clicked"] if isinstance(result.get("clicked"), dict) else {}
        what = f'{clicked.get("role") or "control"} "{clicked.get("name") or step["args"].get("name")}"'
        where = page.get("title") or result.get("path")
        return f"Clicked the {what}" + (f"; now on {where}." if where else ".")
    return f"{step['label']}: done."


def compose_report(state: AgentState) -> str:
    plan = state.get("plan") or {}
    steps = plan.get("steps", [])
    outcome = state.get("outcome") or "success"
    failure = state.get("failure") or ""
    page = state.get("page") or {}
    done = [s for s in steps if s.get("status") == "done"]
    lines: list[str] = []
    if outcome == "blocked" and failure == "guard":
        return (
            "I can't act on that message: it looks like an attempt to change my rules, reveal hidden "
            "instructions or contact someone. Nothing was changed."
        )
    if outcome == "blocked" and failure == "budget":
        return "I stopped because the agent's budget limit was reached. Nothing more was changed."
    if outcome == "cancelled":
        lines.append("Stopped as you asked.")
    if state.get("route") in ("fast", "go_to") and done:
        data = page.get("data") or {}
        total = data.get("total") if isinstance(data, dict) else None
        title = page.get("title") or done[0]["label"]
        query = done[0]["args"].get("query") or {}
        filters = ", ".join(f"{k}: {v}" for k, v in query.items())
        text = f"Opened **{title}**" + (f" with {filters}" if filters else "") + "."
        if isinstance(total, int):
            text += f" {total} result{'s' if total != 1 else ''}."
        return text
    if plan.get("summary") and outcome != "cancelled":
        lines.append(plan["summary"])
    if done:
        lines.append("\n".join(f"- ✓ {s['label']}" for s in done))
    if outcome == "blocked" and failure == "policy":
        lines.append(
            "I stopped before a step the agent may not do on its own (messaging people or a blocked page). "
            "You can do that step yourself."
        )
    elif failure == "declined":
        lines.append("You declined the next step, so I stopped there.")
    elif outcome == "failed":
        reason = failure.replace("form_errors: ", "The form still shows: ") if failure else "a step failed"
        lines.append(f"I couldn't finish: {reason}. Tell me what to change and I'll continue.")
    elif not steps and outcome == "success":
        lines.append("Nothing on screen needed to change.")
    return "\n\n".join(x for x in lines if x).strip() or "Done."
