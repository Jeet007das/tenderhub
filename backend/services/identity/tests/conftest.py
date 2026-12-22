from tenderhub_common.testing import configure_test_env

configure_test_env(
    SEED_DEMO="true",
    SUPER_ADMIN_EMAIL="owner@platform.example",
    ARGON2_TIME_COST="1",
    ARGON2_MEMORY_COST="8192",
    ARGON2_PARALLELISM="1",
)

import json  # noqa: E402
import os  # noqa: E402
import uuid  # noqa: E402

import fakeredis  # noqa: E402
import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from identity_service.main import app  # noqa: E402
from identity_service.models import SCHEMA, Base  # noqa: E402
from tenderhub_common.db import Database  # noqa: E402
from tenderhub_common.demo import DEMO_PASSWORD  # noqa: E402
from tenderhub_common.testing import internal_headers  # noqa: E402

STRONG = "Str0ng!Passw0rd"


@pytest.fixture(scope="session")
async def client():
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    db = Database(os.environ["DATABASE_URL"])
    await db.reset_schema(SCHEMA, Base.metadata)
    app.state.db = db
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c,
    ):
        yield c
    await db.dispose()


@pytest.fixture(scope="session")
def redis():
    return app.state.redis


def unique_email(prefix: str = "user") -> str:
    return f"{prefix}.{uuid.uuid4().hex[:10]}@acme.example"


async def last_event(redis, event_type: str, email: str | None = None) -> dict:
    for _id, fields in reversed(await redis.xrange("tenderhub:events")):
        if fields["type"] == event_type:
            payload = json.loads(fields["payload"])
            if email is None or payload.get("email") == email:
                return payload
    raise AssertionError(f"no {event_type} event for {email}")


def token_from(url: str) -> str:
    return url.split("token=", 1)[1]


def refresh_cookie(response) -> str:
    for header in response.headers.get_list("set-cookie"):
        if header.startswith("th_refresh="):
            return header.split(";", 1)[0].split("=", 1)[1]
    raise AssertionError("no refresh cookie")


async def login(client, email: str, password: str = DEMO_PASSWORD) -> dict:
    r = await client.post("/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    body = r.json()
    body["cookie"] = refresh_cookie(r)
    body["headers"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


async def register_verified(client, redis, email: str, password: str = STRONG, org: str = "Acme Infra") -> dict:
    r = await client.post(
        "/auth/register",
        json={"email": email, "password": password, "full_name": "Test Person", "organization_name": org},
    )
    assert r.status_code == 201, r.text
    event = await last_event(redis, "user.registered", email)
    r = await client.post("/auth/verify-email", json={"token": token_from(event["verify_url"])})
    assert r.status_code == 200, r.text
    return await login(client, email, password)


INTERNAL = internal_headers()


@pytest.fixture(scope="session")
async def owner(client, redis):
    """The platform owner: registering SUPER_ADMIN_EMAIL makes a super admin (after email verification)."""
    session = await register_verified(client, redis, "owner@platform.example", org="Ignored Org")
    return await login(client, "owner@platform.example", STRONG) | {"registered": session["user"]}
