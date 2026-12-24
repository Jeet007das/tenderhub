"""The UI agent's endpoints (/ai/agent/...): served by the engine in ui_agent/, see docs/UI_AGENT_CONTRACT.md."""

from __future__ import annotations

from fastapi import APIRouter, Request
from ui_agent.api import build_router
from ui_agent.service import Engine


def _engine(request: Request) -> Engine:
    engine: Engine = request.app.state.agent_engine
    return engine


router = APIRouter(prefix="/ai/agent")
router.include_router(build_router(_engine))
