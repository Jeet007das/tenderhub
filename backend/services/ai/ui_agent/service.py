"""The engine: starts, resumes and cancels runs, and turns each graph stream into AG-UI events.

A run is one LangGraph thread (thread_id = run id). Each HTTP stream is one *segment*: it ends at the next interrupt
(an app action for the browser, an approval, a question) or at the end of the run. After every segment the ledger
gets the new steps, the plan, the cost and the open interrupt; a resume must answer exactly that interrupt.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import uuid
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import anyio
from langgraph.types import Command

from . import events as ev
from .browser import TabDriver
from .budget import Budget, parse_prices
from .contracts import ResumeIn, RunIn
from .graph import RunDeps, build_graph
from .guards import BotGuard, BotLimits, Counter, InjectionGuard, ProofOfWork, rule_score
from .ledger import FINAL, AgentRun, AgentSession, Ledger, StepRecorder
from .planner import public_plan
from .policy import Communication, Policy
from .ports import Access, Actor, HostPort

log = logging.getLogger("ui_agent")
RESUME_KIND = {"action": "action_result", "approval": "approval", "question": "answer"}
CHAT_STATUS = {"success": "finished", "cancelled": "cancelled"}


class AgentError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code, self.code, self.message = status_code, code, message


@dataclass(frozen=True, slots=True)
class EngineConfig:
    enabled: bool = True
    allowed_origins: tuple[str, ...] = ()
    budget: Budget = field(default_factory=Budget)
    prices: str = ""
    communication: Communication = "blocked"
    pack_dir: Path = Path(__file__).resolve().parent.parent / "packs" / "tenderhub"
    pow_hmac_key: str = ""
    session_hours: int = 12
    retention_days: int = 90
    browser_connect_seconds: float = 90.0  # how long the first browser call may wait for the user to allow it
    browser_group: str = ""  # the browser's tab group for the agent's tabs, named in hints to the user
    planner_max_tokens: int = 8000  # one planner reply, thinking included


class Engine:
    def __init__(
        self,
        config: EngineConfig,
        host: HostPort,
        ledger: Ledger,
        checkpointer: Any,
        counter: Counter,
        guard: InjectionGuard | None = None,
        bot_limits: BotLimits | None = None,
    ) -> None:
        self.config = config
        self.host = host
        self.ledger = ledger
        self.checkpointer = checkpointer
        self.graph = build_graph(checkpointer)
        self.policy = Policy.load(config.pack_dir / "policy.json", config.communication)
        self.prices = parse_prices(config.prices)
        self.guard = guard or InjectionGuard()
        self.bots = BotGuard(counter, bot_limits)
        self.pow = ProofOfWork(config.pow_hmac_key, counter)
        self.counter = counter
        self.cancelled: set[str] = set()  # runs cancelled while a segment of theirs streams in this process

    # ---- access ---------------------------------------------------------------------------------------------------
    async def access(self, request: Any, *, write: bool = False, admin: bool = False) -> Access:
        """The checks every endpoint makes (docs/UI_AGENT_CONTRACT.md section 1). Raises AgentError."""
        acc = await self.host.access(request)
        if write:
            origin = request.headers.get("origin") or ""
            if origin not in self.config.allowed_origins:
                raise AgentError(403, "agent_origin", "The agent only accepts requests from the TenderHub app.")
        if acc.reason == "api_token":
            raise AgentError(403, "agent_interactive_only", "The agent works only in a signed-in browser session.")
        if acc.reason == "permission":
            raise AgentError(403, "forbidden", "You don't have permission to use the UI agent.")
        if acc.reason == "feature":
            raise AgentError(403, "feature_disabled", "The UI agent is turned off by your administrator.")
        if admin:
            if not acc.is_admin:
                raise AgentError(403, "forbidden", "Only a super admin can do that.")
            return acc
        if not self.config.enabled:
            raise AgentError(403, "agent_disabled", "The UI agent is turned off on this server.")
        if await self.ledger.is_blocked(acc.actor.user_id):
            raise AgentError(403, "agent_disabled", "The UI agent is turned off for your account.")
        return acc

    async def status(self, request: Any, tab_id: str | None) -> dict[str, Any]:
        acc = await self.host.access(request)
        reason = acc.reason
        if reason is None and not self.config.enabled:
            reason = "disabled"
        if reason is None and await self.ledger.is_blocked(acc.actor.user_id):
            reason = "blocked"
        verified = False
        if reason is None and tab_id:
            verified = await self.ledger.live_session(acc.actor.user_id, acc.actor.session_id, tab_id) is not None
        models = self.host.models(request, None)
        budget = self.config.budget
        spent = await self.ledger.spent_today(acc.actor.user_id) if reason is None else 0.0
        return {
            "available": reason is None,
            "reason": reason,
            "session_verified": verified,
            "budget": {
                "day_usd": round(spent, 4),
                "day_limit_usd": budget.day_usd,
                "run_limit_usd": budget.run_usd,
                "max_actions": budget.max_actions,
            },
            "models": {role: models.model_for(role) for role in ("router", "planner", "executor")},
            "communication": self.config.communication,
        }

    # ---- bot check ------------------------------------------------------------------------------------------------
    def challenge(self) -> dict[str, Any]:
        return self.pow.challenge()

    async def verify_session(self, request: Any, acc: Access, tab_id: str, proof: str) -> AgentSession:
        ip_hash = self._ip_hash(request)
        if await self.bots.on_new_session(ip_hash) == "block":
            raise AgentError(429, "agent_rate_limited", "Too many new agent sessions. Try again later.")
        if not await self.pow.verify(proof):
            raise AgentError(403, "agent_challenge_failed", "The browser check didn't pass. Reload and try again.")
        actor = acc.actor
        ended = await self.ledger.end_sessions(reason="replaced", user_id=actor.user_id, tab_id=tab_id)
        await self.ledger.cancel_runs(reason="replaced", session_ids=ended)
        return await self.ledger.open_session(
            user_id=actor.user_id,
            email=actor.email,
            sid=actor.session_id,
            tab_id=tab_id,
            ip_hash=ip_hash,
            user_agent=request.headers.get("user-agent"),
        )

    def _ip_hash(self, request: Any) -> str:
        ip = self.host.client_ip(request)
        return hashlib.sha256(f"{self.config.pow_hmac_key}:{ip}".encode()).hexdigest()[:32]

    async def _live_session(self, acc: Access, tab_id: str) -> AgentSession:
        session = await self.ledger.live_session(acc.actor.user_id, acc.actor.session_id, tab_id)
        if session is None:
            raise AgentError(403, "agent_challenge_required", "This tab needs a quick browser check first.")
        return session

    async def _bot_check(self, acc: Access, session: AgentSession, message: str) -> None:
        decision, why = await self.bots.on_message(str(acc.actor.user_id), str(session.id), message)
        if decision == "ok":
            return
        reason = f"bot_{why}"[:40]
        await self.ledger.end_sessions(reason=reason, session_id=session.id)
        await self.ledger.cancel_runs(reason=reason, session_ids=[session.id])
        log.warning("agent bot rule tripped: user=%s rule=%s decision=%s", acc.actor.user_id, why, decision)
        if decision == "block":
            raise AgentError(429, "agent_rate_limited", "Too many agent requests. Wait a few minutes.")
        raise AgentError(403, "agent_challenge_required", "Please wait a moment: the browser check runs again.")

    # ---- runs -----------------------------------------------------------------------------------------------------
    async def start(self, request: Any, acc: Access, body: RunIn) -> AsyncIterator[dict[str, Any]]:
        session = await self._live_session(acc, body.tab_id)
        await self._bot_check(acc, session, body.message)
        actor = acc.actor
        chat_id = await self.host.open_chat(actor, body.chat_id, body.message)
        # A new message supersedes anything this tab was still running or waiting on.
        for old in await self.ledger.cancel_runs(
            reason="superseded", user_id=actor.user_id, tab_id=body.tab_id, waiting_only=True
        ):
            await self._close_cancelled(old)
        for running in await self.ledger.list_runs(user_id=actor.user_id, status="running", limit=50):
            if running.tab_id == body.tab_id:
                self.cancelled.add(str(running.id))
        history, memories = await self.host.context(actor, chat_id)
        await self.host.save_message(chat_id, role="user", content=body.message)
        models = self.host.models(request, body.model_key)
        run = await self.ledger.create_run(
            run_id=uuid.uuid4(),
            chat_id=chat_id,
            user_id=actor.user_id,
            email=actor.email,
            session_id=session.id,
            tab_id=body.tab_id,
            message=body.message,
            message_id=uuid.uuid4(),
            models={role: models.model_for(role) for role in ("router", "planner", "executor", "healer")},
        )
        await self.ledger.touch_session(session.id, new_run=True)
        log.info("agent run started: run=%s user=%s", run.id, actor.user_id)
        deps = await self._deps(request, actor, run, chat_id, body.model_key, history, memories)
        payload = {"message": body.message, "page": body.page.model_dump(), "app": body.app.model_dump()}
        return self._segment(run, actor, payload, deps, resumed=False)

    async def resume(
        self, request: Any, acc: Access, run_id: uuid.UUID, body: ResumeIn
    ) -> AsyncIterator[dict[str, Any]]:
        actor = acc.actor
        run = await self.ledger.get_run(run_id)
        if run is None or run.user_id != actor.user_id:
            raise AgentError(404, "not_found", "Run not found.")
        if run.tab_id != body.tab_id:
            raise AgentError(409, "agent_wrong_tab", "This run belongs to another browser tab.")
        session = await self._live_session(acc, body.tab_id)
        gate = run.interrupt or {}
        if run.status != "waiting" or gate.get("id") != body.interrupt_id:
            raise AgentError(409, "agent_not_waiting", "This run isn't waiting for that anymore.")
        if RESUME_KIND.get(str(gate.get("kind"))) != body.kind:
            raise AgentError(422, "agent_wrong_answer", "That answer doesn't match what the run is waiting for.")
        if body.kind == "answer":
            await self._bot_check(acc, session, body.text or "")
        value = await self._resume_value(run, body)
        claimed = await self.ledger.claim_run(run.id, body.interrupt_id)
        if claimed is None:
            raise AgentError(409, "agent_not_waiting", "This run isn't waiting for that anymore.")
        await self.ledger.touch_session(session.id)
        if body.kind == "answer":
            await self.host.save_message(run.chat_id, role="user", content=(body.text or "").strip())
        history, memories = await self.host.context(actor, run.chat_id)
        deps = await self._deps(request, actor, claimed, run.chat_id, None, history, memories)
        if isinstance(value, AgentError):  # the answer itself was refused: finish the run as blocked
            return self._refused(claimed, actor, value)
        return self._segment(claimed, actor, Command(resume=value), deps, resumed=True, pending=gate)

    async def _resume_value(self, run: AgentRun, body: ResumeIn) -> Any:
        if body.kind == "action_result":
            result = dict(body.result or {})
            if len(json.dumps(result, default=str)) > 200_000:
                result = {"ok": False, "error": "result_too_large"}
            page = result.get("page")
            data = page.get("data") if isinstance(page, dict) else None
            if data is not None and rule_score(json.dumps(data, default=str)[:20000]).attack:
                page["data"] = None  # type: ignore[index]  # page text that looks like instructions never reaches the planner
            return result
        if body.kind == "approval":
            return {"decision": body.decision or "reject"}
        text = (body.text or "").strip()
        if (await self.guard.check(text)).attack:
            return AgentError(400, "blocked", "That answer looked like an attempt to change the agent's rules.")
        return {"text": text}

    async def _deps(
        self,
        request: Any,
        actor: Actor,
        run: AgentRun,
        chat_id: uuid.UUID,
        model_key: str | None,
        history: list[dict[str, str]],
        memories: list[str],
    ) -> RunDeps:
        key = str(run.id)
        port = self.host.browser()
        browser = (
            TabDriver(
                port,
                run.tab_id,
                self.config.allowed_origins,
                connect_timeout=self.config.browser_connect_seconds,
                group=self.config.browser_group,
            )
            if port is not None
            else None
        )
        return RunDeps(
            actor=actor,
            models=self.host.models(request, model_key),
            data=self.host.data(request),
            answer=self.host.answer(request, actor, chat_id, model_key),
            policy=self.policy,
            guard=self.guard,
            prices=self.prices,
            budget=self.config.budget,
            spent_today_usd=await self.ledger.spent_today(actor.user_id, exclude=run.id),
            memories=memories,
            history=history,
            cancelled=lambda: key in self.cancelled,
            browser=browser,
            planner_max_tokens=self.config.planner_max_tokens,
        )

    async def _segment(
        self,
        run: AgentRun,
        actor: Actor,
        payload: Any,
        deps: RunDeps,
        *,
        resumed: bool,
        pending: dict[str, Any] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        config = {"configurable": {"thread_id": str(run.id)}}
        message_id = str(run.message_id)
        recorder = StepRecorder(await self.ledger.next_seq(run.id), run.plan)
        recorder.expect(pending, run.plan)
        ticket, ttl = self.host.ticket(actor, run.id, run.tab_id)
        text: list[str] = []
        citations: list[Any] = []
        shown: list[dict[str, Any]] = []
        error: tuple[str, str] | None = None
        cut = False  # the stream stopped early (cancelled, client gone)
        finished: dict[str, Any] = {}
        yield ev.event(
            ev.RUN_STARTED,
            run_id=str(run.id),
            thread_id=str(run.chat_id),
            message_id=message_id,
            ticket=ticket,
            ticket_expires_in=ttl,
            resumed=resumed,
        )
        try:
            async with aclosing(self.graph.astream(payload, config, context=deps, stream_mode="custom")) as stream:
                async for item in stream:
                    if not isinstance(item, dict) or "type" not in item:
                        continue
                    kind = item["type"]
                    if kind in (ev.TEXT_START, ev.TEXT_CONTENT, ev.TEXT_END):
                        item["message_id"] = message_id
                        if kind == ev.TEXT_CONTENT:
                            text.append(str(item.get("delta") or ""))
                    elif kind == ev.CUSTOM and item.get("name") == "citations":
                        citations = list((item.get("value") or {}).get("items") or [])
                    elif kind == ev.CUSTOM and item.get("name") == "ui":
                        part = (item.get("value") or {}).get("item")
                        if isinstance(part, dict):
                            shown.append(part)
                    recorder.feed(item)
                    yield item
                    if str(run.id) in self.cancelled:
                        cut = True
                        break
        except asyncio.CancelledError, GeneratorExit:
            cut = True
            raise
        except Exception as exc:
            log.exception("agent run failed: run=%s", run.id)
            error = ("agent_error", self._error_message(exc))
        finally:
            with anyio.CancelScope(shield=True):
                finished = await self._finish_segment(run, actor, recorder, text, citations, error, cut, shown)
        if error:
            yield ev.event(ev.RUN_ERROR, run_id=str(run.id), code=error[0], message=error[1])
            return
        outcome = finished["outcome"]
        done = ev.event(ev.RUN_FINISHED, run_id=str(run.id), outcome=outcome, message_id=message_id)
        if outcome == "interrupt":
            done["interrupt"] = finished["interrupt"]
        yield done

    @staticmethod
    def _error_message(exc: Exception) -> str:
        name = type(exc).__name__
        if "LLM" in name or "Provider" in name or "Timeout" in name:
            return "The AI model didn't respond. Try again in a moment."
        return "The agent hit an error and stopped. Nothing more was changed."

    async def _finish_segment(
        self,
        run: AgentRun,
        actor: Actor,
        recorder: StepRecorder,
        text: list[str],
        citations: list[Any],
        error: tuple[str, str] | None,
        cut: bool,
        shown: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        key = str(run.id)
        config = {"configurable": {"thread_id": key}}
        values: dict[str, Any] = {}
        gate: dict[str, Any] | None = None
        try:
            snap = await self.graph.aget_state(config)
            values = dict(snap.values or {})
            if snap.interrupts and not cut and not error:
                gate = dict(snap.interrupts[0].value)
        except Exception:
            log.exception("reading the run state failed: run=%s", run.id)
        if error:
            recorder.feed(ev.event(ev.RUN_ERROR, code=error[0], message=error[1]))
        was_cancelled = cut or key in self.cancelled
        if gate is not None:
            status = "waiting"
            if gate.get("kind") in ("approval", "question"):
                recorder.feed(ev.event(ev.RUN_FINISHED, interrupt=gate))
        elif error:
            status = "failed"
        elif was_cancelled:
            status = "cancelled"
        else:
            status = {"success": "success", "failed": "failed", "blocked": "blocked", "cancelled": "cancelled"}.get(
                str(values.get("outcome") or "success"), "success"
            )
        answer = str(values.get("answer") or "".join(text)).strip()
        if was_cancelled and status == "cancelled" and not answer:
            answer = "Stopped as you asked."
        added, status = await self.ledger.save_progress(
            run.id,
            status=status,
            steps=recorder.take(),
            plan=public_plan(values.get("plan")),
            cost=values.get("cost"),
            answer=answer if status != "waiting" else None,
            interrupt=gate,
            error_code=error[0] if error else (str(values.get("failure"))[:60] if values.get("failure") else None),
            route=values.get("route"),
            actions=values.get("actions"),
        )
        if run.session_id:
            await self.ledger.touch_session(run.session_id, cost_usd=added)
        if status != "waiting":
            gate = None
        if status in FINAL:
            self.cancelled.discard(key)
            await self._forget(run.id)
            cost = values.get("cost") or {}
            plan = values.get("plan") or {}
            summary = str(plan.get("summary") or answer)[:200]
            await self.host.save_message(
                run.chat_id,
                role="assistant",
                content=answer or "Done.",
                message_id=run.message_id,
                tool_calls=[
                    {"name": "ui_agent", "status": CHAT_STATUS.get(status, "failed"), "summary": summary, "run_id": key}
                ],
                citations=citations,
                ui=shown or [],
                model_key=(cost.get("models") or [None])[-1],
                input_tokens=int(cost.get("input_tokens") or 0),
                output_tokens=int(cost.get("output_tokens") or 0),
                status="ok" if status in ("success", "blocked", "cancelled") else "error",
            )
            log.info("agent run finished: run=%s status=%s usd=%.4f", run.id, status, float(cost.get("usd") or 0))
        outcome = "interrupt" if status == "waiting" else status
        return {"outcome": outcome, "interrupt": gate}

    async def _refused(self, run: AgentRun, actor: Actor, problem: AgentError) -> AsyncIterator[dict[str, Any]]:
        recorder = StepRecorder(await self.ledger.next_seq(run.id), run.plan)
        ticket, ttl = self.host.ticket(actor, run.id, run.tab_id)
        message_id = str(run.message_id)
        text = "I can't act on that answer: it looks like an attempt to change my rules. Nothing more was changed."
        items = [
            ev.event(
                ev.RUN_STARTED,
                run_id=str(run.id),
                thread_id=str(run.chat_id),
                message_id=message_id,
                ticket=ticket,
                ticket_expires_in=ttl,
                resumed=True,
            ),
            ev.log("blocked", problem.message),
            ev.event(ev.TEXT_START, role="assistant", message_id=message_id),
            ev.event(ev.TEXT_CONTENT, delta=text, message_id=message_id),
            ev.event(ev.TEXT_END, message_id=message_id),
        ]
        for item in items:
            recorder.feed(item)
            yield item
        with anyio.CancelScope(shield=True):
            await self.ledger.save_progress(
                run.id, status="blocked", steps=recorder.take(), answer=text, error_code="guard"
            )
            await self._forget(run.id)
            await self.host.save_message(
                run.chat_id,
                role="assistant",
                content=text,
                message_id=run.message_id,
                tool_calls=[{"name": "ui_agent", "status": "failed", "summary": "Blocked", "run_id": str(run.id)}],
            )
        yield ev.event(ev.RUN_FINISHED, run_id=str(run.id), outcome="blocked", message_id=message_id)

    async def cancel(self, run_id: uuid.UUID, *, reason: str = "user") -> bool:
        """Stop a run: a streaming segment stops at its next event; a waiting run is closed at once."""
        self.cancelled.add(str(run_id))
        ids = await self.ledger.cancel_runs(reason=reason, run_id=run_id, waiting_only=True)
        for run in ids:
            await self._close_cancelled(run)
        row = await self.ledger.get_run(run_id)
        return bool(row and row.status in ("cancelled", "running"))

    async def cancel_where(
        self, *, reason: str, user_id: uuid.UUID | None = None, session_ids: list[uuid.UUID] | None = None
    ) -> None:
        """For logouts, admin actions and blocks: waiting runs close now, streaming ones at their next event."""
        for run_id in await self.ledger.cancel_runs(
            reason=reason, user_id=user_id, session_ids=session_ids, waiting_only=True
        ):
            await self._close_cancelled(run_id)
        for run in await self.ledger.list_runs(user_id=user_id, status="running", limit=500):
            if session_ids is None or run.session_id in session_ids:
                self.cancelled.add(str(run.id))

    async def end_login_session(self, user_id: uuid.UUID, sid: str | None, reason: str) -> None:
        ended = await self.ledger.end_sessions(reason=reason, user_id=user_id, sid=sid or None)
        await self.cancel_where(reason=reason, user_id=user_id, session_ids=ended if sid else None)

    async def _close_cancelled(self, run_id: uuid.UUID) -> None:
        row = await self.ledger.get_run(run_id)
        await self._forget(run_id)
        if row is None:
            return
        await self.host.save_message(
            row.chat_id,
            role="assistant",
            content="Stopped. Nothing more was changed.",
            message_id=row.message_id,
            tool_calls=[
                {
                    "name": "ui_agent",
                    "status": "cancelled",
                    "summary": (row.plan or {}).get("summary") or "",
                    "run_id": str(row.id),
                }
            ],
        )

    async def _forget(self, run_id: uuid.UUID) -> None:
        """Drop a finished run's checkpoints (the ledger keeps the record)."""
        try:
            await self.checkpointer.adelete_thread(str(run_id))
        except Exception:
            log.warning("could not delete checkpoints of run %s", run_id)

    async def housekeeping(self) -> None:
        for run_id in await self.ledger.sweep():
            await self._close_cancelled(run_id)
        removed = await self.ledger.purge(self.config.retention_days)
        if removed:
            log.info("agent ledger purge: %s old runs removed", removed)
