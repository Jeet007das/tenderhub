from tenderhub_common.testing import configure_test_env

configure_test_env()

import fakeredis  # noqa: E402
import pytest  # noqa: E402
import respx  # noqa: E402
from document_service.config import SCHEMA, get_settings  # noqa: E402
from document_service.main import app as document_app  # noqa: E402
from document_service.models import Base  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import text  # noqa: E402
from tenderhub_common.db import Database  # noqa: E402

TENDER_URL = "http://127.0.0.1:9002"


@pytest.fixture(scope="session")
async def database():
    db = Database(get_settings().database_url)
    await db.reset_schema(SCHEMA, Base.metadata)
    yield db
    await db.dispose()


@pytest.fixture
def tender_api():
    with respx.mock(base_url=TENDER_URL, assert_all_called=False) as mock:
        yield mock


@pytest.fixture
async def client(database, tender_api):
    async with database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {SCHEMA}.documents"))
    state = document_app.state
    for attr in ("bus", "features", "storage", "signer", "tender"):
        if hasattr(state, attr):
            delattr(state, attr)
    state.db = database
    state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    async with (
        document_app.router.lifespan_context(document_app),
        AsyncClient(transport=ASGITransport(app=document_app), base_url="http://document") as http,
    ):
        http.app = document_app  # type: ignore[attr-defined]
        yield http
