from tenderhub_common.testing import configure_test_env

configure_test_env()

import fakeredis  # noqa: E402
import pytest  # noqa: E402
from gateway_service.main import app  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402


@pytest.fixture(scope="session")
async def client():
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app, client=("203.0.113.7", 5555)), base_url="http://gw") as c,
    ):
        yield c


@pytest.fixture(autouse=True)
async def clean_limits():
    await app.state.redis.flushdb()
