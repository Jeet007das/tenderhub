from tenderhub_common.testing import configure_test_env

# Fake SMTP settings: tests must never see or use real mail credentials.
configure_test_env(
    CONSUMER_ENABLED="false",
    SCHEDULER_ENABLED="false",
    APP_BASE_URL="http://localhost:5173",
    SMTP_HOST="smtp.invalid",
    SMTP_USERNAME="tests@tenderhub.invalid",
    SMTP_PASSWORD="not-a-real-password",
    EMAIL_FROM="tests@tenderhub.invalid",
)

import fakeredis  # noqa: E402
import pytest  # noqa: E402
import respx  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from notification_service.config import SCHEMA, get_settings  # noqa: E402
from notification_service.main import app as notification_app  # noqa: E402
from notification_service.models import Base  # noqa: E402
from sqlalchemy import text  # noqa: E402
from tenderhub_common.db import Database  # noqa: E402

IDENTITY_URL = "http://127.0.0.1:9001"
TENDER_URL = "http://127.0.0.1:9002"


@pytest.fixture(scope="session")
async def database():
    db = Database(get_settings().database_url)
    await db.reset_schema(SCHEMA, Base.metadata)
    yield db
    await db.dispose()


@pytest.fixture
def upstream():
    with respx.mock(assert_all_called=False) as mock:
        yield mock


@pytest.fixture
async def client(database, upstream):
    async with database.engine.begin() as conn:
        await conn.execute(
            text(f"TRUNCATE {SCHEMA}.notifications, {SCHEMA}.preferences, {SCHEMA}.audit_logs, {SCHEMA}.mail_log")
        )
    state = notification_app.state
    for attr in ("bus", "features", "identity", "tender", "mailer", "processor"):
        if hasattr(state, attr):
            delattr(state, attr)
    state.db = database
    state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    async with (
        notification_app.router.lifespan_context(notification_app),
        AsyncClient(transport=ASGITransport(app=notification_app), base_url="http://notification") as http,
    ):
        http.app = notification_app  # type: ignore[attr-defined]
        yield http
