import httpx
import respx
from gateway_service.config import get_settings
from tenderhub_common.security import Principal
from tenderhub_common.testing import auth_headers, make_principal, signer

TENDER = "http://127.0.0.1:9002"
IDENTITY = "http://127.0.0.1:9001"
USER = make_principal(permissions=("tender.view",))


async def test_routes_strip_api_and_forward_headers(client):
    with respx.mock(assert_all_mocked=True) as mock:
        route = mock.get(f"{TENDER}/tenders/search").mock(return_value=httpx.Response(200, json={"items": []}))
        r = await client.get(
            "/api/tenders/search?q=road%20works&states=MH,KA",
            headers=auth_headers(USER) | {"X-Internal-Token": "forged", "X-Forwarded-For": "1.2.3.4"},
        )
    assert r.status_code == 200 and r.json() == {"items": []}
    sent = route.calls.last.request
    assert sent.url.raw_path == b"/tenders/search?q=road%20works&states=MH,KA"
    assert sent.headers["authorization"].startswith("Bearer ")
    assert "x-internal-token" not in sent.headers
    assert sent.headers["x-forwarded-for"] == "203.0.113.7"
    assert sent.headers["x-request-id"] == r.headers["x-request-id"]
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"


async def test_prefix_table(client):
    h = auth_headers(USER)
    with respx.mock(assert_all_mocked=True) as mock:
        audit = mock.get("http://127.0.0.1:9005/admin/audit").mock(return_value=httpx.Response(200, json={}))
        users = mock.get(f"{IDENTITY}/admin/users").mock(return_value=httpx.Response(200, json={}))
        tools = mock.get("http://127.0.0.1:9006/mcp-tools/template").mock(return_value=httpx.Response(200, json={}))
        mcp = mock.post("http://127.0.0.1:9006/mcp").mock(return_value=httpx.Response(200, json={"jsonrpc": "2.0"}))
        ai = mock.get("http://127.0.0.1:9004/ai/models").mock(return_value=httpx.Response(200, json=[]))
        await client.get("/api/admin/audit", headers=h)
        await client.get("/api/admin/users", headers=h)
        await client.get("/api/mcp-tools/template", headers=h)
        await client.get("/api/ai/models", headers=h)
        r = await client.post(
            "/mcp", json={"jsonrpc": "2.0", "method": "tools/list", "id": 1}
        )  # MCP authenticates itself
    assert r.status_code == 200
    assert all(x.call_count == 1 for x in (audit, users, tools, mcp, ai))
    assert (await client.get("/api/unknown/thing", headers=h)).status_code == 404


async def test_internal_and_traversal_blocked(client):
    h = auth_headers(USER)
    with respx.mock(assert_all_mocked=True, assert_all_called=False) as mock:
        catch_all = mock.route().mock(return_value=httpx.Response(200))
        for path in (
            "/api/tenders/internal/reminders",
            "/api/internal/users/1",
            "/api/tenders/..%2Finternal/x",
            "/api/tenders/%2e%2e/internal",
        ):
            r = await client.get(path, headers=h)
            assert r.status_code == 404, path
        assert catch_all.call_count == 0


async def test_auth_precheck(client):
    with respx.mock(assert_all_mocked=True, assert_all_called=False) as mock:
        me = mock.get(f"{IDENTITY}/me").mock(return_value=httpx.Response(200, json={}))
        login = mock.post(f"{IDENTITY}/auth/login").mock(return_value=httpx.Response(200, json={}))
        content = mock.get(url__regex=r"http://127.0.0.1:9003/documents/.+/content").mock(
            return_value=httpx.Response(200, content=b"img")
        )
        assert (await client.get("/api/me")).json()["error"]["code"] == "unauthorized"
        assert (await client.get("/api/me", headers={"Authorization": "Bearer nope"})).json()["error"]["code"] == (
            "invalid_token"
        )
        expired, _ = signer().sign(USER, ttl_seconds=-5)
        r = await client.get("/api/me", headers={"Authorization": f"Bearer {expired}"})
        assert r.status_code == 401 and r.json()["error"]["code"] == "token_expired"
        assert me.call_count == 0
        assert (await client.post("/api/auth/login", json={})).status_code == 200
        assert (await client.get("/api/documents/abc/content?exp=1&sig=x")).status_code == 200
        assert (await client.get("/api/documents/abc/content")).status_code == 401
        public = mock.get(f"{IDENTITY}/public/config").mock(return_value=httpx.Response(200, json={}))
        assert (await client.get("/api/public/config")).status_code == 200 and public.call_count == 1
    assert login.call_count == 1 and content.call_count == 1


async def test_set_cookie_passthrough(client):
    with respx.mock(assert_all_mocked=True) as mock:
        mock.post(f"{IDENTITY}/auth/refresh").mock(
            return_value=httpx.Response(
                200,
                json={"access_token": "x"},
                headers=[("set-cookie", "th_refresh=a; Path=/api/auth; HttpOnly"), ("set-cookie", "other=b; Path=/")],
            )
        )
        r = await client.post("/api/auth/refresh", headers={"Cookie": "th_refresh=old"})
    cookies = r.headers.get_list("set-cookie")
    assert r.status_code == 200 and len(cookies) == 2 and cookies[0].startswith("th_refresh=a")


class _Stream(httpx.AsyncByteStream):
    def __init__(self, gen):
        self.gen = gen

    def __aiter__(self):
        return self.gen


async def test_sse_streams_through(client):
    chunks = [b'event: token\ndata: {"text": "Hel"}\n\n', b'event: token\ndata: {"text": "lo"}\n\n']

    async def stream():
        for chunk in chunks:
            yield chunk

    with respx.mock(assert_all_mocked=True) as mock:
        mock.post(url__regex=r"http://127.0.0.1:9004/ai/chat/sessions/.+/messages").mock(
            return_value=httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=_Stream(stream()))
        )
        received = b""
        async with client.stream(
            "POST", "/api/ai/chat/sessions/s1/messages", json={"content": "hi"}, headers=auth_headers(USER)
        ) as r:
            assert r.headers["content-type"].startswith("text/event-stream")
            assert r.headers["x-accel-buffering"] == "no"
            async for part in r.aiter_raw():
                received += part
    assert received == b"".join(chunks)


async def test_multipart_upload_is_forwarded(client):
    with respx.mock(assert_all_mocked=True) as mock:
        route = mock.post("http://127.0.0.1:9003/documents").mock(return_value=httpx.Response(201, json={"id": "d1"}))
        r = await client.post(
            "/api/documents",
            headers=auth_headers(USER),
            files={"file": ("boq.pdf", b"%PDF-1.7 hello", "application/pdf")},
            data={"kind": "tender_document"},
        )
    assert r.status_code == 201
    sent = route.calls.last.request
    assert sent.headers["content-type"].startswith("multipart/form-data")
    assert b"%PDF-1.7 hello" in sent.content and b"tender_document" in sent.content


async def test_rate_limits(client):
    settings = get_settings()
    settings.rate_limit_auth_per_minute = 3
    try:
        with respx.mock(assert_all_mocked=True) as mock:
            login = mock.post(f"{IDENTITY}/auth/login").mock(return_value=httpx.Response(401, json={}))
            codes = [(await client.post("/api/auth/login", json={})).status_code for _ in range(4)]
            r = await client.post("/api/auth/login", json={})
        assert codes == [401, 401, 401, 429] and login.call_count == 3
        assert r.json()["error"]["code"] == "rate_limited" and int(r.headers["retry-after"]) >= 1
    finally:
        settings.rate_limit_auth_per_minute = 10


async def test_rate_limiter_fails_open(client):
    limiter = client._transport.app.state.limiter  # type: ignore[attr-defined]
    real = limiter.redis

    class Broken:
        async def incr(self, key):
            raise ConnectionError("down")

    limiter.redis = Broken()
    try:
        with respx.mock(assert_all_mocked=True) as mock:
            mock.post(f"{IDENTITY}/auth/login").mock(return_value=httpx.Response(200, json={}))
            assert (await client.post("/api/auth/login", json={})).status_code == 200
    finally:
        limiter.redis = real


async def test_upstream_unavailable(client):
    with respx.mock(assert_all_mocked=True) as mock:
        mock.get(f"{TENDER}/meta/states").mock(side_effect=httpx.ConnectError("refused"))
        r = await client.get("/api/meta/states", headers=auth_headers(USER))
    assert r.status_code == 502 and r.json()["error"]["code"] == "upstream_unavailable"


async def test_system_health(client):
    admin: Principal = make_principal(permissions=("admin.system.view",))
    with respx.mock(assert_all_mocked=True) as mock:
        for port in (9001, 9002, 9003, 9005, 9006):
            mock.get(f"http://127.0.0.1:{port}/health/ready").mock(
                return_value=httpx.Response(200, json={"status": "ready", "checks": {"database": True}})
            )
        mock.get("http://127.0.0.1:9004/health/ready").mock(side_effect=httpx.ConnectError("down"))
        r = await client.get("/api/system/health", headers=auth_headers(admin))
    services = {s["name"]: s for s in r.json()["services"]}
    assert services["gateway"]["status"] == "up" and services["identity"]["status"] == "up"
    assert services["ai"]["status"] == "down" and services["tender"]["checks"] == {"database": True}
    assert (await client.get("/api/system/health", headers=auth_headers(USER))).status_code == 403


async def test_cors_preflight(client):
    r = await client.options(
        "/api/tenders/search",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert r.headers["access-control-allow-credentials"] == "true"
    r = await client.options(
        "/api/tenders/search", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"}
    )
    assert "access-control-allow-origin" not in r.headers


async def test_frontend_static_and_spa_fallback(client, tmp_path):
    settings = get_settings()
    original = settings.frontend_dist
    settings.frontend_dist = tmp_path / "missing"
    try:
        assert (await client.get("/")).status_code == 404
        dist = tmp_path / "dist"
        (dist / "assets").mkdir(parents=True)
        (dist / "index.html").write_text("<html>app</html>")
        (dist / "assets" / "app.js").write_text("console.log(1)")
        (tmp_path / "secret.txt").write_text("nope")
        settings.frontend_dist = dist
        r = await client.get("/")
        assert r.status_code == 200 and "app" in r.text and r.headers["cache-control"] == "no-cache"
        r = await client.get("/assets/app.js")
        assert "immutable" in r.headers["cache-control"] and r.text == "console.log(1)"
        assert "app</html>" in (await client.get("/tenders/123")).text
        assert "nope" not in (await client.get("/..%2Fsecret.txt")).text
    finally:
        settings.frontend_dist = original
