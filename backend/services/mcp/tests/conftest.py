from tenderhub_common.testing import configure_test_env

configure_test_env()

import asyncio  # noqa: E402
import os  # noqa: E402
from contextlib import asynccontextmanager  # noqa: E402

import fakeredis  # noqa: E402
import httpx  # noqa: E402
import pytest  # noqa: E402
from mcp_service.main import app  # noqa: E402
from mcp_service.models import Base  # noqa: E402
from sqlalchemy import text  # noqa: E402
from tenderhub_common.db import Database  # noqa: E402

BASE_URL = "http://127.0.0.1:9006"
_STATE = ("bus", "features", "clients", "registry", "mcp_sessions", "caller_resolver", "redis")


@asynccontextmanager
async def run_lifespan(application):
    """Enter and exit the lifespan in one task: its anyio task group must not cross tasks."""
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
    await database.reset_schema("mcp", Base.metadata)
    yield database
    await database.dispose()


@pytest.fixture
async def client(db):
    async with db.engine.begin() as conn:
        await conn.execute(text("TRUNCATE mcp.custom_tools, mcp.builtin_overrides"))
    for attr in _STATE:
        if hasattr(app.state, attr):
            delattr(app.state, attr)
    app.state.db = db
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    async with (
        run_lifespan(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=BASE_URL) as c,
    ):
        yield c
