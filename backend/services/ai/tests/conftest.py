import tempfile

from tenderhub_common.testing import configure_test_env

configure_test_env(
    CHROMA_DIR=tempfile.mkdtemp(prefix="ai-chroma-"),
    INDEX_ON_STARTUP="false",
    CONSUME_EVENTS="false",
    SEED_KNOWLEDGE="true",
    BEDROCK_ENABLED="false",
    OLLAMA_ENABLED="false",
    TRANSCRIBE_PROVIDER="fake",
    UI_AGENT_CHECKPOINTS="memory",
    UI_AGENT_EXECUTOR="app",  # browser tests set app.state.agent_browser
)

import asyncio  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
from contextlib import asynccontextmanager  # noqa: E402

import fakeredis  # noqa: E402
import httpx  # noqa: E402
import pytest  # noqa: E402
from ai_service.main import app, settings  # noqa: E402
from ai_service.models import Base  # noqa: E402
from ai_service.providers.base import ToolSpec  # noqa: E402
from sqlalchemy import text  # noqa: E402
from tenderhub_common.db import Database  # noqa: E402
from ui_agent.ledger import Base as AgentBase  # noqa: E402

BASE_URL = "http://127.0.0.1:9004"
TENDER_ID = "11111111-1111-1111-1111-111111111111"
_STATE = (
    "bus",
    "features",
    "clients",
    "hub",
    "models",
    "vectors",
    "indexer",
    "insights",
    "toolbox_factory",
    "graph",
    "memory",
    "background",
    "redis",
    "settings",
    "agent_engine",
    "agent_models",
    "agent_browser",
)


class FakeToolbox:
    """Stands in for the MCP client: one read-only search tool; records calls (name, arguments, bearer)."""

    def __init__(self, bearer: str, calls: list):
        self.bearer = bearer
        self.calls = calls
        self.tools = [ToolSpec("search_tenders", "Search tenders", {"type": "object", "properties": {}})]

    async def call(self, name, arguments):
        self.calls.append((name, arguments, self.bearer))
        card = {"id": TENDER_ID, "reference_no": "MH/PWD/1", "title": "Road works", "url": f"/tenders/{TENDER_ID}"}
        return json.dumps({"items": [card], "total": 1}), True

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return None


@asynccontextmanager
async def run_lifespan(application):
    """Enter and exit the lifespan in one task: anyio task groups must not cross tasks."""
    ready, stop, errors = asyncio.Event(), asyncio.Event(), []

    async def runner():
        try:
            async with application.router.lifespan_context(application):
                ready.set()
                await stop.wait()
        except BaseException as exc:
            errors.append(exc)
            ready.set()

    task = asyncio.create_task(runner())
    await ready.wait()
    if errors:
        raise errors[0]
    try:
        yield
    finally:
        stop.set()
        await task


@pytest.fixture(scope="session")
async def db():
    database = Database(os.environ["DATABASE_URL"])
    await database.reset_schema("ai", Base.metadata)
    await database.reset_schema("uiagent", AgentBase.metadata)
    yield database
    await database.dispose()


@pytest.fixture
def tool_calls():
    return []


@pytest.fixture
async def client(db, tmp_path, tool_calls):
    async with db.engine.begin() as conn:
        await conn.execute(
            text(
                "TRUNCATE ai.chat_messages, ai.chat_sessions, ai.settings, ai.insight_cache, ai.kb_documents, "
                "ai.user_memories, ai.memory_prefs, uiagent.steps, uiagent.runs, uiagent.sessions, uiagent.blocks"
            )
        )
    for attr in _STATE:
        if hasattr(app.state, attr):
            delattr(app.state, attr)
    app.state.settings = settings.model_copy(update={"chroma_dir": tmp_path / "chroma"})
    app.state.db = db
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app.state.toolbox_factory = lambda bearer: FakeToolbox(bearer, tool_calls)
    async with (
        run_lifespan(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=BASE_URL) as c,
    ):
        await asyncio.gather(*app.state.background)  # knowledge seeding
        yield c


def parse_sse(body: str) -> list[tuple[str, dict]]:
    events = []
    for block in body.replace("\r\n", "\n").split("\n\n"):
        name, data = None, []
        for line in block.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data.append(line[5:].strip())
        if name and data:
            events.append((name, json.loads("\n".join(data))))
    return events
