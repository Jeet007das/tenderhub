import uuid

import fakeredis
import pytest
from fastapi import Depends
from httpx import ASGITransport, AsyncClient
from tenderhub_common.app import create_service_app
from tenderhub_common.config import CommonSettings
from tenderhub_common.events import EventBus
from tenderhub_common.features import FeatureGate, FeatureState, require_feature
from tenderhub_common.security import CurrentUser, Principal, require_permissions
from tenderhub_common.testing import auth_headers, make_principal, signer


def build_app():
    app = create_service_app(name="test", settings=CommonSettings(), use_db=False)
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)

    @app.get("/me")
    async def me(p: CurrentUser) -> dict:
        return {"email": p.email, "roles": sorted(p.roles)}

    @app.get("/admin", dependencies=[Depends(require_permissions("admin.users.view"))])
    async def admin() -> dict:
        return {"ok": True}

    @app.get("/ai", dependencies=[Depends(require_feature("ai_chat"))])
    async def ai() -> dict:
        return {"ok": True}

    return app


@pytest.fixture
async def client():
    app = build_app()
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c,
    ):
        c.app = app  # type: ignore[attr-defined]
        yield c


async def test_auth_and_errors(client):
    r = await client.get("/me")
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
    assert r.headers["x-request-id"]
    r = await client.get("/me", headers={"Authorization": "Bearer junk"})
    assert r.json()["error"]["code"] == "invalid_token"
    p = make_principal(roles=("bidder",), permissions=("tender.view",))
    r = await client.get("/me", headers=auth_headers(p))
    assert r.status_code == 200 and r.json()["roles"] == ["bidder"]
    r = await client.get("/admin", headers=auth_headers(p))
    assert r.status_code == 403 and r.json()["error"]["details"] == {"required": ["admin.users.view"]}
    ok = make_principal(permissions=("admin.users.view",))
    assert (await client.get("/admin", headers=auth_headers(ok))).status_code == 200


async def test_expired_token(client):
    token, _ = signer().sign(make_principal(), ttl_seconds=-10)
    r = await client.get("/me", headers={"Authorization": f"Bearer {token}"})
    assert r.json()["error"]["code"] == "token_expired"


async def test_feature_gate(client):
    gate: FeatureGate = client.app.state.features
    p = make_principal(roles=("bidder",))
    assert (await client.get("/ai", headers=auth_headers(p))).status_code == 200
    await gate.publish({"ai_chat": FeatureState(enabled=False)})
    r = await client.get("/ai", headers=auth_headers(p))
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_disabled"
    await gate.publish({"ai_chat": FeatureState(enabled=True, roles=("procurement_officer",))})
    assert (await client.get("/ai", headers=auth_headers(p))).status_code == 403
    sa = make_principal(roles=("super_admin",))
    assert (await client.get("/ai", headers=auth_headers(sa))).status_code == 200


async def test_health(client):
    r = await client.get("/health/ready")
    assert r.status_code == 200 and r.json()["checks"] == {"redis": True}


async def test_event_bus_roundtrip_and_dead_letter():
    redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    bus = EventBus(redis, "tender", stream=f"s:{uuid.uuid4().hex}")
    await bus.ensure_group("notification")
    seen = []

    async def ok(event):
        seen.append((event.type, event.payload["tender_id"]))

    async def boom(event):
        raise RuntimeError("x")

    await bus.publish("tender.published", {"tender_id": "t1"}, actor_id="u1")
    await bus.publish("bid.submitted", {"tender_id": "t2"})
    n = await bus.process_batch("notification", "c1", {"tender.*": ok, "bid.submitted": boom}, block_ms=10)
    assert n == 2 and seen == [("tender.published", "t1")]
    assert await redis.xlen("tenderhub:events:dlq") == 1
    assert await bus.process_batch("notification", "c1", {"*": ok}, block_ms=10) == 0


def test_principal_claims_roundtrip():
    p = make_principal(roles=("admin",), permissions=("a", "b"))
    q = Principal.from_claims(p.claims() | {"jti": "x"})
    assert q.user_id == p.user_id and q.permissions == p.permissions and q.is_admin and not q.is_super_admin
