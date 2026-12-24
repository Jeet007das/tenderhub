"""HTTP API of the UI agent (docs/UI_AGENT_CONTRACT.md). Mount it in any FastAPI app:

engine = Engine(config, host, ledger, checkpointer, redis)
app.include_router(build_router(lambda request: request.app.state.agent_engine), prefix="/ai/agent")
install_errors(app)
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator, Callable
from typing import Annotated, Any

from fastapi import APIRouter, FastAPI, Query, Request
from fastapi.responses import JSONResponse
from sse_starlette import EventSourceResponse

from . import events as ev
from .contracts import BlockIn, CancelIn, ResumeIn, RunIn, SessionIn
from .ledger import run_out, session_out
from .service import AgentError, Engine

EngineOf = Callable[[Request], Engine]
SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


def install_errors(app: FastAPI) -> None:
    @app.exception_handler(AgentError)
    async def _agent_error(_: Request, exc: AgentError) -> JSONResponse:
        body = {"error": {"code": exc.code, "message": exc.message, "details": None}}
        return JSONResponse(body, status_code=exc.status_code)


def _stream(events: AsyncIterator[dict[str, Any]]) -> EventSourceResponse:
    async def encoded() -> AsyncIterator[dict[str, str]]:
        async for item in events:
            yield ev.sse(item)

    return EventSourceResponse(encoded(), ping=15, headers=SSE_HEADERS)


def _jsonable(data: Any) -> Any:
    return json.loads(json.dumps(data, default=str))


def build_router(engine_of: EngineOf) -> APIRouter:
    router = APIRouter(tags=["ui agent"])

    @router.get("/status")
    async def status(request: Request, tab_id: Annotated[str | None, Query(max_length=64)] = None) -> Any:
        return await engine_of(request).status(request, tab_id)

    @router.get("/challenge")
    async def challenge(request: Request) -> Any:
        engine = engine_of(request)
        await engine.access(request)
        return engine.challenge()

    @router.post("/sessions")
    async def open_session(body: SessionIn, request: Request) -> Any:
        engine = engine_of(request)
        acc = await engine.access(request, write=True)
        row = await engine.verify_session(request, acc, body.tab_id, body.proof)
        return _jsonable(
            {"session_id": row.id, "tab_id": row.tab_id, "verified_at": row.verified_at, "expires_at": row.expires_at}
        )

    @router.post("/runs")
    async def start_run(body: RunIn, request: Request) -> EventSourceResponse:
        engine = engine_of(request)
        acc = await engine.access(request, write=True)
        return _stream(await engine.start(request, acc, body))

    @router.post("/runs/{run_id}/resume")
    async def resume_run(run_id: uuid.UUID, body: ResumeIn, request: Request) -> EventSourceResponse:
        engine = engine_of(request)
        acc = await engine.access(request, write=True)
        return _stream(await engine.resume(request, acc, run_id, body))

    @router.post("/runs/{run_id}/cancel")
    async def cancel_run(run_id: uuid.UUID, body: CancelIn, request: Request) -> Any:
        engine = engine_of(request)
        acc = await engine.access(request, write=True)
        run = await engine.ledger.get_run(run_id)
        if run is None or run.user_id != acc.actor.user_id:
            raise AgentError(404, "not_found", "Run not found.")
        if run.tab_id != body.tab_id:
            raise AgentError(409, "agent_wrong_tab", "This run belongs to another browser tab.")
        await engine.cancel(run_id, reason="user")
        return {"status": "cancelled"}

    @router.get("/runs")
    async def chat_runs(request: Request, chat_id: uuid.UUID) -> Any:
        engine = engine_of(request)
        acc = await engine.access(request)
        rows = await engine.ledger.runs_for_chat(chat_id, acc.actor.user_id)
        return _jsonable([run_out(run, steps) for run, steps in rows])

    @router.get("/runs/{run_id}")
    async def get_run(run_id: uuid.UUID, request: Request) -> Any:
        engine = engine_of(request)
        acc = await engine.access(request)
        found = await engine.ledger.run_with_steps(run_id)
        if found is None or found[0].user_id != acc.actor.user_id:
            raise AgentError(404, "not_found", "Run not found.")
        return _jsonable(run_out(*found))

    # ---- admin ----------------------------------------------------------------------------------------------------
    @router.get("/admin/summary")
    async def admin_summary(request: Request) -> Any:
        engine = engine_of(request)
        await engine.access(request, admin=True)
        return await engine.ledger.summary()

    @router.get("/admin/sessions")
    async def admin_sessions(request: Request, active: bool | None = None) -> Any:
        engine = engine_of(request)
        await engine.access(request, admin=True)
        return _jsonable([session_out(s) for s in await engine.ledger.list_sessions(active=active)])

    @router.get("/admin/runs")
    async def admin_runs(
        request: Request,
        user_id: uuid.UUID | None = None,
        status: Annotated[str | None, Query(max_length=12)] = None,
        limit: Annotated[int, Query(ge=1, le=500)] = 100,
    ) -> Any:
        engine = engine_of(request)
        await engine.access(request, admin=True)
        rows = await engine.ledger.list_runs(user_id=user_id, status=status, limit=limit)
        return _jsonable([run_out(r) for r in rows])

    @router.get("/admin/runs/{run_id}")
    async def admin_run(run_id: uuid.UUID, request: Request) -> Any:
        engine = engine_of(request)
        await engine.access(request, admin=True)
        found = await engine.ledger.run_with_steps(run_id)
        if found is None:
            raise AgentError(404, "not_found", "Run not found.")
        return _jsonable(run_out(*found))

    @router.post("/admin/sessions/{session_id}/end")
    async def admin_end_session(session_id: uuid.UUID, request: Request) -> Any:
        engine = engine_of(request)
        await engine.access(request, write=True, admin=True)
        if await engine.ledger.get_session(session_id) is None:
            raise AgentError(404, "not_found", "Session not found.")
        ended = await engine.ledger.end_sessions(reason="admin_ended", session_id=session_id)
        await engine.cancel_where(reason="admin_ended", session_ids=ended or [session_id])
        row = await engine.ledger.get_session(session_id)
        return _jsonable(session_out(row)) if row else None

    @router.post("/admin/runs/{run_id}/cancel")
    async def admin_cancel_run(run_id: uuid.UUID, request: Request) -> Any:
        engine = engine_of(request)
        await engine.access(request, write=True, admin=True)
        if await engine.ledger.get_run(run_id) is None:
            raise AgentError(404, "not_found", "Run not found.")
        await engine.cancel(run_id, reason="admin_cancelled")
        found = await engine.ledger.run_with_steps(run_id)
        return _jsonable(run_out(found[0])) if found else None

    @router.put("/admin/blocks/{user_id}")
    async def admin_block(user_id: uuid.UUID, body: BlockIn, request: Request) -> Any:
        engine = engine_of(request)
        acc = await engine.access(request, write=True, admin=True)
        await engine.ledger.set_block(user_id, body.blocked, body.reason, acc.actor.user_id)
        if body.blocked:
            await engine.ledger.end_sessions(reason="blocked", user_id=user_id)
            await engine.cancel_where(reason="blocked", user_id=user_id)
        return {"user_id": str(user_id), "blocked": body.blocked}

    return router
