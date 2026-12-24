"""The agent's record (schema `uiagent`): verified browser sessions, runs, every step of a run, and admin blocks.

This is what the activity panel replays after a reload and what an administrator reviews. It stores what the agent
did and why, not secrets: arguments pass through events.masked() before they are written, and form values that look
secret are hidden. Rows older than the retention period are purged.
"""

from __future__ import annotations

import datetime as dt
import json
import uuid
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    MetaData,
    String,
    Text,
    Uuid,
    delete,
    func,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from .events import masked

SCHEMA = "uiagent"
FINAL = ("success", "failed", "cancelled", "blocked")


NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(schema=SCHEMA, naming_convention=NAMING)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


class AgentSession(Base):
    """One verified browser tab of one login session."""

    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    user_email: Mapped[str] = mapped_column(String(320))
    sid: Mapped[str | None] = mapped_column(String(64), index=True)  # the login session (refresh-token family)
    tab_id: Mapped[str] = mapped_column(String(64))
    ip_hash: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(300))
    verified_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now)
    ended_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    end_reason: Mapped[str | None] = mapped_column(String(40))
    runs: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AgentRun(Base):
    __tablename__ = "runs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    chat_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    user_email: Mapped[str] = mapped_column(String(320))
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey(f"{SCHEMA}.sessions.id", ondelete="SET NULL"), index=True
    )
    tab_id: Mapped[str] = mapped_column(String(64))
    message: Mapped[str] = mapped_column(Text)
    # running | waiting | success | failed | cancelled | blocked
    status: Mapped[str] = mapped_column(String(12), default="running", index=True)
    route: Mapped[str | None] = mapped_column(String(12))
    plan: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    answer: Mapped[str] = mapped_column(Text, default="")
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    models: Mapped[dict[str, str]] = mapped_column(JSONB, default=dict)
    cost_models: Mapped[list[str]] = mapped_column(JSONB, default=list)
    # The open interrupt (what a resume must answer): {"id", "kind", ...}. Null when the run isn't waiting.
    interrupt: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    actions: Mapped[int] = mapped_column(Integer, default=0)
    message_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # the assistant chat message
    error_code: Mapped[str | None] = mapped_column(String(60))
    started_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
    finished_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class AgentStep(Base):
    __tablename__ = "steps"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey(f"{SCHEMA}.runs.id", ondelete="CASCADE"), index=True)
    seq: Mapped[int] = mapped_column(Integer)
    # thinking | plan | action | data | check | question | approval | answer | error | info
    kind: Mapped[str] = mapped_column(String(12))
    name: Mapped[str] = mapped_column(String(80), default="")
    label: Mapped[str] = mapped_column(String(300), default="")
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    ok: Mapped[bool | None] = mapped_column(Boolean)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now)


class AgentBlock(Base):
    __tablename__ = "blocks"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    blocked: Mapped[bool] = mapped_column(Boolean, default=True)
    reason: Mapped[str | None] = mapped_column(String(300))
    by_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


# ---- the ledger ---------------------------------------------------------------------------------------------------
class StepRecorder:
    """Turns the engine's event stream into a compact list of steps (one row per meaningful thing, not per token)."""

    def __init__(self, start_seq: int = 0, plan: dict[str, Any] | None = None) -> None:
        self.seq = start_seq
        self.rows: list[dict[str, Any]] = []
        self.thinking: list[str] = []
        self.calls: dict[str, dict[str, Any]] = {}
        self.plan_key = self.key(plan)

    @staticmethod
    def key(plan: dict[str, Any] | None) -> str:
        if not plan:
            return ""
        return str((plan.get("summary"), [(s.get("id"), s.get("label")) for s in plan.get("steps", [])]))

    def _add(
        self,
        kind: str,
        name: str = "",
        label: str = "",
        detail: dict[str, Any] | None = None,
        ok: bool | None = None,
        duration_ms: int | None = None,
    ) -> None:
        self.seq += 1
        self.rows.append(
            {
                "seq": self.seq,
                "kind": kind,
                "name": name[:80],
                "label": label[:300],
                "detail": masked(detail or {}),
                "ok": ok,
                "duration_ms": duration_ms,
                "at": _now(),
            }
        )

    def flush_thinking(self) -> None:
        text = "".join(self.thinking).strip()
        self.thinking = []
        if text:
            self._add("thinking", "reasoning", text[:300], {"text": text[:4000]})

    def feed(self, item: dict[str, Any]) -> None:
        kind = item.get("type")
        if kind == "REASONING_MESSAGE_CONTENT":
            self.thinking.append(str(item.get("delta") or ""))
            return
        self.flush_thinking()
        if kind == "STATE_SNAPSHOT" and item.get("plan"):
            plan = item["plan"]
            key = self.key(plan)
            if key != self.plan_key and plan.get("steps"):
                self.plan_key = key
                self._add("plan", "plan", plan.get("summary") or "Plan", {"plan": plan})
        elif kind == "TOOL_CALL_START":
            self.calls[item["tool_call_id"]] = {
                "name": item.get("tool_call_name", ""),
                "label": item.get("label", ""),
                "kind": item.get("kind", "app"),
                "step_id": item.get("step_id"),
            }
        elif kind == "TOOL_CALL_ARGS":
            call = self.calls.get(item["tool_call_id"])
            if call is not None:
                call["args"] = str(item.get("delta") or "")[:4000]
        elif kind == "TOOL_CALL_RESULT":
            call = self.calls.pop(item["tool_call_id"], {"name": "", "label": "", "kind": "app"})
            step_kind = "data" if call.get("kind") == "data" else "action"
            self._add(
                step_kind,
                call["name"],
                call["label"],
                {
                    "kind": call.get("kind", "app"),  # app (the tab ran it), browser (Playwright did), data
                    "args": call.get("args"),
                    "result": item.get("content"),
                    "step_id": call.get("step_id"),
                    "tool_call_id": item["tool_call_id"],
                },
                bool(item.get("ok")),
                item.get("duration_ms"),
            )
        elif kind == "CUSTOM" and item.get("name") == "log":
            value = item.get("value") or {}
            level = value.get("level", "info")
            step_kind = {"check": "check", "blocked": "error", "warning": "info"}.get(level, "info")
            self._add(
                step_kind,
                level,
                value.get("text", ""),
                {"step_id": value.get("step_id")},
                ok=False if level == "blocked" else (True if level == "check" else None),
            )
        elif kind == "RUN_FINISHED" and item.get("interrupt"):
            gate = item["interrupt"]
            if gate.get("kind") == "approval":
                self._add(
                    "approval",
                    "approval",
                    gate.get("title", ""),
                    {"summary": gate.get("summary"), "values": gate.get("values")},
                )
            elif gate.get("kind") == "question":
                self._add("question", "question", gate.get("text", ""))
        elif kind == "RUN_ERROR":
            self._add("error", str(item.get("code") or "error"), str(item.get("message") or ""), ok=False)

    def expect(self, gate: dict[str, Any] | None, plan: dict[str, Any] | None) -> None:
        """A resumed stream receives the result of an action that the previous stream sent to the browser: carry that
        call's name, label and arguments over so the step is recorded in full."""
        if not gate or gate.get("kind") != "action" or not gate.get("id"):
            return
        step: dict[str, Any] = next(
            (s for s in (plan or {}).get("steps", []) if s.get("id") == gate.get("step_id")), {}
        )
        args = json.dumps(masked(gate.get("args") or {}), ensure_ascii=False, default=str)[:4000]
        self.calls[str(gate["id"])] = {
            "name": str(gate.get("name") or ""),
            "label": str(step.get("label") or ""),
            "kind": "app",
            "step_id": gate.get("step_id"),
            "args": args,
        }

    def take(self) -> list[dict[str, Any]]:
        self.flush_thinking()
        rows, self.rows = self.rows, []
        return rows


class Ledger:
    def __init__(self, sessionmaker: async_sessionmaker[AsyncSession], *, session_hours: int = 12) -> None:
        self.sessionmaker = sessionmaker
        self.session_hours = session_hours

    # sessions
    async def open_session(
        self, *, user_id: uuid.UUID, email: str, sid: str, tab_id: str, ip_hash: str | None, user_agent: str | None
    ) -> AgentSession:
        now = _now()
        async with self.sessionmaker() as db:
            await db.execute(
                update(AgentSession)
                .where(AgentSession.user_id == user_id, AgentSession.tab_id == tab_id, AgentSession.ended_at.is_(None))
                .values(ended_at=now, end_reason="replaced")
            )
            row = AgentSession(
                user_id=user_id,
                user_email=email,
                sid=sid or None,
                tab_id=tab_id,
                ip_hash=ip_hash,
                user_agent=(user_agent or "")[:300] or None,
                verified_at=now,
                last_seen_at=now,
                expires_at=now + dt.timedelta(hours=self.session_hours),
            )
            db.add(row)
            await db.commit()
            return row

    async def live_session(self, user_id: uuid.UUID, sid: str, tab_id: str) -> AgentSession | None:
        async with self.sessionmaker() as db:
            row = await db.scalar(
                select(AgentSession)
                .where(
                    AgentSession.user_id == user_id,
                    AgentSession.tab_id == tab_id,
                    AgentSession.ended_at.is_(None),
                    AgentSession.expires_at > _now(),
                    AgentSession.sid == (sid or None),
                )
                .order_by(AgentSession.created_at.desc())
                .limit(1)
            )
            return row

    async def touch_session(self, session_id: uuid.UUID, cost_usd: float = 0.0, new_run: bool = False) -> None:
        async with self.sessionmaker() as db:
            values: dict[str, Any] = {"last_seen_at": _now(), "cost_usd": AgentSession.cost_usd + cost_usd}
            if new_run:
                values["runs"] = AgentSession.runs + 1
            await db.execute(update(AgentSession).where(AgentSession.id == session_id).values(**values))
            await db.commit()

    async def end_sessions(
        self,
        *,
        reason: str,
        user_id: uuid.UUID | None = None,
        sid: str | None = None,
        session_id: uuid.UUID | None = None,
        tab_id: str | None = None,
    ) -> list[uuid.UUID]:
        """End live sessions matching the filter; returns their ids (their runs get cancelled by the caller)."""
        query = update(AgentSession).where(AgentSession.ended_at.is_(None))
        if session_id is not None:
            query = query.where(AgentSession.id == session_id)
        if user_id is not None:
            query = query.where(AgentSession.user_id == user_id)
        if sid:
            query = query.where(AgentSession.sid == sid)
        if tab_id:
            query = query.where(AgentSession.tab_id == tab_id)
        async with self.sessionmaker() as db:
            result = await db.execute(query.values(ended_at=_now(), end_reason=reason[:40]).returning(AgentSession.id))
            ids = [row[0] for row in result]
            await db.commit()
        return ids

    async def get_session(self, session_id: uuid.UUID) -> AgentSession | None:
        async with self.sessionmaker() as db:
            return await db.get(AgentSession, session_id)

    async def list_sessions(self, *, active: bool | None = None, limit: int = 200) -> list[AgentSession]:
        query = select(AgentSession).order_by(AgentSession.last_seen_at.desc()).limit(limit)
        if active:
            query = query.where(AgentSession.ended_at.is_(None), AgentSession.expires_at > _now())
        elif active is False:
            query = query.where(AgentSession.ended_at.is_not(None))
        async with self.sessionmaker() as db:
            return list((await db.scalars(query)).all())

    # runs
    async def create_run(
        self,
        *,
        run_id: uuid.UUID,
        chat_id: uuid.UUID,
        user_id: uuid.UUID,
        email: str,
        session_id: uuid.UUID | None,
        tab_id: str,
        message: str,
        models: dict[str, str],
        message_id: uuid.UUID,
    ) -> AgentRun:
        async with self.sessionmaker() as db:
            row = AgentRun(
                id=run_id,
                chat_id=chat_id,
                user_id=user_id,
                user_email=email,
                session_id=session_id,
                tab_id=tab_id,
                message=message,
                models=models,
                message_id=message_id,
                status="running",
            )
            db.add(row)
            await db.commit()
            return row

    async def get_run(self, run_id: uuid.UUID) -> AgentRun | None:
        async with self.sessionmaker() as db:
            return await db.get(AgentRun, run_id)

    async def claim_run(self, run_id: uuid.UUID, interrupt_id: str) -> AgentRun | None:
        """Atomically move a waiting run whose open interrupt has this id back to running (one resume wins)."""
        async with self.sessionmaker() as db:
            row = await db.scalar(
                update(AgentRun)
                .where(
                    AgentRun.id == run_id, AgentRun.status == "waiting", AgentRun.interrupt["id"].astext == interrupt_id
                )
                .values(status="running", updated_at=_now())
                .returning(AgentRun)
            )
            await db.commit()
            return row

    async def save_progress(
        self,
        run_id: uuid.UUID,
        *,
        status: str,
        steps: list[dict[str, Any]],
        plan: dict[str, Any] | None = None,
        cost: dict[str, Any] | None = None,
        answer: str | None = None,
        interrupt: dict[str, Any] | None = None,
        error_code: str | None = None,
        route: str | None = None,
        actions: int | None = None,
    ) -> tuple[float, str]:
        """Write new steps and the run's latest state. Returns (cost added since the last save in USD, the run's
        status now). A run that is already over keeps its status (for example cancelled while a stream ran)."""
        added = 0.0
        async with self.sessionmaker() as db:
            row = await db.get(AgentRun, run_id, with_for_update=True)
            if row is None:
                return 0.0, status
            if row.status in FINAL:
                status = row.status
            for step in steps:
                db.add(AgentStep(run_id=run_id, **step))
            row.status = status
            row.interrupt = interrupt if status == "waiting" else None
            if plan is not None:
                row.plan = plan
            if cost is not None:
                usd = float(cost.get("usd") or 0.0)
                added = max(0.0, usd - (row.cost_usd or 0.0))
                row.cost_usd = usd
                row.input_tokens = int(cost.get("input_tokens") or 0)
                row.output_tokens = int(cost.get("output_tokens") or 0)
                row.cost_models = [str(m) for m in cost.get("models") or []]
            if answer is not None and not row.answer:
                row.answer = answer
            if error_code is not None and not row.error_code:
                row.error_code = error_code[:60]
            if route is not None:
                row.route = route[:12]
            if actions is not None:
                row.actions = actions
            if status in FINAL and row.finished_at is None:
                row.finished_at = _now()
            row.updated_at = _now()
            await db.commit()
        return added, status

    async def next_seq(self, run_id: uuid.UUID) -> int:
        async with self.sessionmaker() as db:
            return int(
                await db.scalar(select(func.coalesce(func.max(AgentStep.seq), 0)).where(AgentStep.run_id == run_id))
                or 0
            )

    async def cancel_runs(
        self,
        *,
        reason: str,
        run_id: uuid.UUID | None = None,
        user_id: uuid.UUID | None = None,
        session_ids: list[uuid.UUID] | None = None,
        tab_id: str | None = None,
        waiting_only: bool = False,
    ) -> list[uuid.UUID]:
        states = ("waiting",) if waiting_only else ("running", "waiting")
        query = update(AgentRun).where(AgentRun.status.in_(states))
        if tab_id is not None:
            query = query.where(AgentRun.tab_id == tab_id)
        if run_id is not None:
            query = query.where(AgentRun.id == run_id)
        if user_id is not None:
            query = query.where(AgentRun.user_id == user_id)
        if session_ids is not None:
            if not session_ids:
                return []
            query = query.where(AgentRun.session_id.in_(session_ids))
        async with self.sessionmaker() as db:
            result = await db.execute(
                query.values(
                    status="cancelled", interrupt=None, error_code=reason[:60], finished_at=_now(), updated_at=_now()
                ).returning(AgentRun.id)
            )
            ids = [r[0] for r in result]
            await db.commit()
        return ids

    async def runs_for_chat(self, chat_id: uuid.UUID, user_id: uuid.UUID) -> list[tuple[AgentRun, list[AgentStep]]]:
        async with self.sessionmaker() as db:
            runs = list(
                (
                    await db.scalars(
                        select(AgentRun)
                        .where(AgentRun.chat_id == chat_id, AgentRun.user_id == user_id)
                        .order_by(AgentRun.started_at)
                    )
                ).all()
            )
            steps = await self._steps(db, [r.id for r in runs])
        return [(r, steps.get(r.id, [])) for r in runs]

    async def run_with_steps(self, run_id: uuid.UUID) -> tuple[AgentRun, list[AgentStep]] | None:
        async with self.sessionmaker() as db:
            row = await db.get(AgentRun, run_id)
            if row is None:
                return None
            steps = await self._steps(db, [row.id])
        return row, steps.get(row.id, [])

    @staticmethod
    async def _steps(db: AsyncSession, run_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[AgentStep]]:
        if not run_ids:
            return {}
        out: dict[uuid.UUID, list[AgentStep]] = {}
        rows = await db.scalars(select(AgentStep).where(AgentStep.run_id.in_(run_ids)).order_by(AgentStep.seq))
        for step in rows:
            out.setdefault(step.run_id, []).append(step)
        return out

    async def list_runs(
        self, *, user_id: uuid.UUID | None = None, status: str | None = None, limit: int = 100
    ) -> list[AgentRun]:
        query = select(AgentRun).order_by(AgentRun.started_at.desc()).limit(max(1, min(limit, 500)))
        if user_id is not None:
            query = query.where(AgentRun.user_id == user_id)
        if status:
            query = query.where(AgentRun.status == status)
        async with self.sessionmaker() as db:
            return list((await db.scalars(query)).all())

    async def spent_today(self, user_id: uuid.UUID, exclude: uuid.UUID | None = None) -> float:
        start = dt.datetime.now(dt.UTC).replace(hour=0, minute=0, second=0, microsecond=0)
        query = select(func.coalesce(func.sum(AgentRun.cost_usd), 0.0)).where(
            AgentRun.user_id == user_id, AgentRun.started_at >= start
        )
        if exclude is not None:
            query = query.where(AgentRun.id != exclude)
        async with self.sessionmaker() as db:
            value = await db.scalar(query)
        return float(value or 0.0)

    async def summary(self) -> dict[str, Any]:
        start = dt.datetime.now(dt.UTC).replace(hour=0, minute=0, second=0, microsecond=0)
        async with self.sessionmaker() as db:
            active = await db.scalar(
                select(func.count())
                .select_from(AgentSession)
                .where(AgentSession.ended_at.is_(None), AgentSession.expires_at > _now())
            )
            runs = await db.scalar(select(func.count()).select_from(AgentRun).where(AgentRun.started_at >= start))
            cost = await db.scalar(
                select(func.coalesce(func.sum(AgentRun.cost_usd), 0.0)).where(AgentRun.started_at >= start)
            )
            failures = await db.scalar(
                select(func.count())
                .select_from(AgentRun)
                .where(AgentRun.started_at >= start, AgentRun.status.in_(("failed", "blocked")))
            )
            blocked = await db.scalar(select(func.count()).select_from(AgentBlock).where(AgentBlock.blocked.is_(True)))
        return {
            "active_sessions": int(active or 0),
            "runs_today": int(runs or 0),
            "cost_today_usd": round(float(cost or 0.0), 4),
            "failures_today": int(failures or 0),
            "blocked_users": int(blocked or 0),
        }

    # blocks
    async def is_blocked(self, user_id: uuid.UUID) -> bool:
        async with self.sessionmaker() as db:
            row = await db.get(AgentBlock, user_id)
            return bool(row and row.blocked)

    async def set_block(self, user_id: uuid.UUID, blocked: bool, reason: str | None, by: uuid.UUID) -> None:
        async with self.sessionmaker() as db:
            row = await db.get(AgentBlock, user_id)
            if row is None:
                db.add(AgentBlock(user_id=user_id, blocked=blocked, reason=reason, by_user_id=by))
            else:
                row.blocked, row.reason, row.by_user_id, row.at = blocked, reason, by, _now()
            await db.commit()

    # retention
    async def purge(self, days: int) -> int:
        cutoff = _now() - dt.timedelta(days=days)
        async with self.sessionmaker() as db:
            result = await db.execute(delete(AgentRun).where(AgentRun.started_at < cutoff).returning(AgentRun.id))
            runs = len(result.all())
            await db.execute(delete(AgentSession).where(AgentSession.last_seen_at < cutoff))
            await db.commit()
        return runs

    async def sweep(
        self, *, running_minutes: int = 10, action_minutes: int = 15, gate_hours: int = 24
    ) -> list[uuid.UUID]:
        """Close runs nobody will continue: stuck `running` (the process restarted mid-run), waiting for a browser
        action that never came back (tab closed), or waiting a day for an approval or answer."""
        now = _now()
        async with self.sessionmaker() as db:
            rows = (
                await db.execute(
                    select(AgentRun.id, AgentRun.status, AgentRun.interrupt, AgentRun.updated_at).where(
                        AgentRun.status.in_(("running", "waiting"))
                    )
                )
            ).all()
        stale: list[uuid.UUID] = []
        for run_id, status, gate, updated in rows:
            age = now - updated
            kind = (gate or {}).get("kind")
            if (
                (status == "running" and age > dt.timedelta(minutes=running_minutes))
                or (status == "waiting" and kind == "action" and age > dt.timedelta(minutes=action_minutes))
                or (status == "waiting" and age > dt.timedelta(hours=gate_hours))
            ):
                stale.append(run_id)
        for run_id in stale:
            await self.cancel_runs(reason="timed_out", run_id=run_id)
        return stale


def run_out(run: AgentRun, steps: list[AgentStep] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": run.id,
        "chat_id": run.chat_id,
        "user_id": run.user_id,
        "user_email": run.user_email,
        "session_id": run.session_id,
        "tab_id": run.tab_id,
        "message": run.message,
        "status": run.status,
        "plan": run.plan,
        "answer": run.answer or "",
        "cost": {
            "usd": round(run.cost_usd or 0.0, 6),
            "input_tokens": run.input_tokens or 0,
            "output_tokens": run.output_tokens or 0,
            "models": list(run.cost_models or []),
        },
        "models": run.models or {},
        "error_code": run.error_code,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
        "message_id": run.message_id,
        "interrupt": run.interrupt if run.status == "waiting" else None,
    }
    if steps is not None:
        out["steps"] = [
            {
                "seq": s.seq,
                "kind": s.kind,
                "name": s.name,
                "label": s.label,
                "detail": s.detail,
                "ok": s.ok,
                "duration_ms": s.duration_ms,
                "at": s.at,
            }
            for s in steps
        ]
    return out


def session_out(row: AgentSession) -> dict[str, Any]:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "user_email": row.user_email,
        "sid": row.sid,
        "tab_id": row.tab_id,
        "verified_at": row.verified_at,
        "last_seen_at": row.last_seen_at,
        "ended_at": row.ended_at,
        "end_reason": row.end_reason,
        "runs": row.runs,
        "cost_usd": round(row.cost_usd or 0.0, 4),
        "user_agent": row.user_agent,
        "expires_at": row.expires_at,
    }
