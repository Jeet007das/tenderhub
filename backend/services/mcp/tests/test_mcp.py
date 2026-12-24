import json

import httpx
import httpx2
import pytest
import respx
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp_service.main import app
from mcp_service.schema_check import SchemaError, validate_arguments
from tenderhub_common.features import FeatureState
from tenderhub_common.testing import TEST_INTERNAL_TOKEN, auth_headers, make_principal, signer

from .conftest import BASE_URL

TENDER = "http://127.0.0.1:9002"
IDENTITY = "http://127.0.0.1:9001"
ADMIN = make_principal(roles=("admin",), permissions=("tools.manage", "mcp.use", "tender.view", "dashboard.view"))
BIDDER = make_principal(roles=("bidder",), permissions=("tender.view", "mcp.use", "dashboard.view"))
CARD = {
    "id": "11111111-1111-1111-1111-111111111111",
    "reference_no": "MH/PWD/1",
    "title": "Road",
    "status": "published",
}

VALID_TOOL = {
    "name": "tender_by_id",
    "title": "Tender by id",
    "description": "Fetch one tender by its id.",
    "service": "tender",
    "path_template": "/tenders/{tender_id}",
    "input_schema": {"type": "object", "properties": {"tender_id": {"type": "string"}}, "required": ["tender_id"]},
    "required_permission": "tender.view",
}


def mcp_client(headers: dict[str, str]) -> Client:
    http = httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), headers=headers, base_url=BASE_URL)
    return Client(streamable_http_client(f"{BASE_URL}/mcp", http_client=http), cache=None)


async def test_rest_needs_tools_manage(client):
    assert (await client.get("/mcp-tools", headers=auth_headers(BIDDER))).status_code == 403
    r = await client.get("/mcp-tools", headers=auth_headers(ADMIN))
    assert r.status_code == 200
    names = {t["name"] for t in r.json()}
    assert {"search_tenders", "get_tender", "add_to_watchlist"} <= names and len(names) == 10


@pytest.mark.parametrize(
    ("change", "fragment"),
    [
        ({"method": "POST"}, "GET"),
        ({"path_template": "/internal/tenders/{tender_id}"}, "plain path"),
        ({"path_template": "/admin/users"}, "must start with"),
        ({"path_template": "/tenders/{other}"}, "property of input_schema"),
        ({"name": "Bad Name"}, "name must match"),
        ({"name": "search_tenders"}, "built-in"),
        ({"service": "billing"}, "service must be"),
        ({"required_permission": "nope.nope"}, "unknown permission"),
    ],
)
async def test_custom_tool_validation(client, change, fragment):
    r = await client.post("/mcp-tools", json=VALID_TOOL | change, headers=auth_headers(ADMIN))
    assert r.status_code == 422, r.text
    assert fragment in r.json()["error"]["message"]


async def test_custom_tool_crud(client):
    h = auth_headers(ADMIN)
    r = await client.post("/mcp-tools", json=VALID_TOOL, headers=h)
    assert r.status_code == 201, r.text
    tool = r.json()
    assert tool["source"] == "custom" and tool["read_only"] and tool["created_by_email"] == ADMIN.email
    assert (await client.post("/mcp-tools", json=VALID_TOOL, headers=h)).status_code == 409
    r = await client.patch(f"/mcp-tools/{tool['id']}", json={"title": "Tender lookup", "enabled": False}, headers=h)
    assert r.json()["title"] == "Tender lookup" and r.json()["enabled"] is False
    r = await client.patch(f"/mcp-tools/{tool['id']}", json={"path_template": "/admin/x"}, headers=h)
    assert r.status_code == 422
    assert (await client.delete(f"/mcp-tools/{tool['id']}", headers=h)).status_code == 204
    assert (await client.delete(f"/mcp-tools/{tool['id']}", headers=h)).status_code == 404


async def test_template_import_and_connection_info(client):
    h = auth_headers(ADMIN)
    template = (await client.get("/mcp-tools/template", headers=h)).json()
    r = await client.post("/mcp-tools/import", json={"tools": template["tools"]}, headers=h)
    assert r.json() == {"created": 3, "updated": 0, "errors": []}
    r = await client.post("/mcp-tools/import", json={"tools": [*template["tools"], {"name": "x"}]}, headers=h)
    assert r.json()["updated"] == 3 and len(r.json()["errors"]) == 1
    info = (await client.get("/mcp-tools/connection-info", headers=auth_headers(BIDDER))).json()
    assert info["mcp_url"].endswith("/mcp") and "claude mcp add --transport http" in info["claude_code_command"]


async def test_feature_gate_on_tool_builder(client):
    await app.state.features.publish({"tool_builder": FeatureState(enabled=False)})
    r = await client.get("/mcp-tools", headers=auth_headers(ADMIN))
    assert r.json()["error"]["code"] == "feature_disabled"


async def test_mcp_auth_policy(client):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    r = await client.post("/mcp", json=body)
    assert r.status_code == 401 and "Bearer" in r.headers["www-authenticate"]
    no_mcp = make_principal(permissions=("tender.view",))
    assert (await client.post("/mcp", json=body, headers=auth_headers(no_mcp))).status_code == 403
    await app.state.features.publish({"mcp_access": FeatureState(enabled=False)})
    r = await client.post("/mcp", json=body, headers=auth_headers(BIDDER))
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_disabled"


async def test_mcp_list_and_call_with_rbac(client):
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(f"{TENDER}/tenders/search").mock(
            return_value=httpx.Response(200, json={"total": 1, "items": [CARD]})
        )
        headers = auth_headers(BIDDER)
        async with mcp_client(headers) as mcp:
            names = {t.name for t in (await mcp.list_tools()).tools}
            assert "search_tenders" in names and "add_to_watchlist" in names
            assert "my_bids" not in names and "market_insights" not in names  # needs other permissions
            result = await mcp.call_tool("search_tenders", {"query": "road", "states": "MH,KA", "limit": "5"})
        assert not result.is_error
        data = json.loads(result.content[0].text)
        assert data["total"] == 1 and data["items"][0]["url"] == f"/tenders/{CARD['id']}"
        sent = route.calls.last.request
        assert sent.headers["authorization"] == headers["Authorization"]
        assert sent.url.params["states"] == "MH,KA" and sent.url.params["page_size"] == "5"
        assert "x-internal-token" not in sent.headers


async def test_bad_arguments_are_tool_errors(client):
    async with mcp_client(auth_headers(BIDDER)) as mcp:
        result = await mcp.call_tool("search_tenders", {"limit": 500})
        assert result.is_error and "at most 25" in result.content[0].text
        result = await mcp.call_tool("my_bids", {})
        assert result.is_error and "Unknown tool" in result.content[0].text


async def test_assistant_gets_read_only_tools(client):
    chat_user = make_principal(permissions=("ai.chat", "tender.view"))
    headers = auth_headers(chat_user) | {"X-Internal-Token": TEST_INTERNAL_TOKEN}
    async with mcp_client(headers) as mcp:
        names = {t.name for t in (await mcp.list_tools()).tools}
        tools = {t.name: t for t in (await mcp.list_tools()).tools}
    assert "search_tenders" in names and "add_to_watchlist" not in names
    assert all(t.annotations.read_only_hint for t in tools.values())


async def test_personal_access_token_exchange(client):
    access, _ = signer().sign(BIDDER)
    with respx.mock(assert_all_called=False) as mock:
        exchange = mock.post(f"{IDENTITY}/internal/tokens/exchange")
        exchange.side_effect = lambda req: (
            httpx.Response(200, json={"access_token": access, "expires_in": 300, "user_id": str(BIDDER.user_id)})
            if json.loads(req.content)["token"] == "th_pat_good"
            else httpx.Response(401, json={"error": {"code": "invalid_token", "message": "bad"}})
        )
        async with mcp_client({"Authorization": "Bearer th_pat_good"}) as mcp:
            assert any(t.name == "get_tender" for t in (await mcp.list_tools()).tools)
        async with mcp_client({"Authorization": "Bearer th_pat_good"}) as mcp:
            await mcp.list_tools()
        assert exchange.call_count == 1  # cached
        assert exchange.calls.last.request.headers["x-internal-token"] == TEST_INTERNAL_TOKEN
        r = await client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            headers={"Authorization": "Bearer th_pat_bad"},
        )
        assert r.status_code == 401


async def test_custom_tool_over_mcp_and_disabling(client):
    h = auth_headers(ADMIN)
    assert (await client.post("/mcp-tools", json=VALID_TOOL, headers=h)).status_code == 201
    await client.patch("/mcp-tools/builtin/get_tender", json={"enabled": False}, headers=h)
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(url__regex=rf"{TENDER}/tenders/.+").mock(return_value=httpx.Response(200, json=CARD))
        async with mcp_client(auth_headers(BIDDER)) as mcp:
            names = {t.name for t in (await mcp.list_tools()).tools}
            assert "tender_by_id" in names and "get_tender" not in names
            result = await mcp.call_tool("tender_by_id", {"tender_id": "a/../b c"})
        assert not result.is_error and json.loads(result.content[0].text)["reference_no"] == "MH/PWD/1"
        assert route.calls.last.request.url.raw_path == b"/tenders/a%2F..%2Fb%20c"


async def test_tool_builder_test_run(client):
    with respx.mock(assert_all_called=False) as mock:
        mock.get(f"{TENDER}/meta/states").mock(
            return_value=httpx.Response(200, json=[{"code": "MH", "name": "Maharashtra", "region": "West"}])
        )
        r = await client.post("/mcp-tools/list_states/test", json={"arguments": {}}, headers=auth_headers(ADMIN))
    assert r.json()["ok"] is True and r.json()["result"][0]["code"] == "MH"
    r = await client.post(
        "/mcp-tools/search_tenders/test", json={"arguments": {"bogus": 1}}, headers=auth_headers(ADMIN)
    )
    assert r.json()["ok"] is False and "unknown argument" in r.json()["result"]


def test_argument_validation_subset():
    schema = {
        "type": "object",
        "properties": {
            "n": {"type": "integer", "minimum": 1},
            "tags": {"type": "array", "items": {"type": "string"}},
            "flag": {"type": "boolean"},
            "kind": {"type": "string", "enum": ["a", "b"]},
        },
        "required": ["n"],
    }
    assert validate_arguments(schema, {"n": "3", "tags": "x, y", "flag": "true"}) == {
        "n": 3,
        "tags": ["x", "y"],
        "flag": True,
    }
    for bad in ({}, {"n": 0}, {"n": 1, "kind": "c"}, {"n": 1, "extra": 1}, {"n": 1.5}):
        with pytest.raises(SchemaError):
            validate_arguments(schema, bad)


async def test_metrics_come_with_a_chart_resource(client):
    rows = [
        {"status": "published", "count": 836},
        {"status": "awarded", "count": 451},
        {"status": "under_evaluation", "count": 111},
    ]
    with respx.mock(assert_all_called=False) as mock:
        mock.get(f"{TENDER}/metrics/status").mock(return_value=httpx.Response(200, json=rows))
        async with mcp_client(auth_headers(BIDDER)) as mcp:
            tools = {t.name: t for t in (await mcp.list_tools()).tools}
            result = await mcp.call_tool("tender_metrics", {"group_by": "status"})
    assert tools["tender_metrics"].meta == {"ui": {"resourceUri": "ui://tenderhub/chart/tender_metrics"}}
    assert tools["search_tenders"].meta is None
    assert json.loads(result.content[0].text)["rows"][0]["count"] == 836  # text first, for the model
    embedded = result.content[1]
    assert embedded.type == "resource" and embedded.resource.mime_type == "application/vnd.tenderhub.ui+json"
    ui = json.loads(embedded.resource.text)
    assert ui["uri"].startswith("ui://tenderhub/chart/tender_metrics-") and ui["spec"]["type"] == "donut"
    assert [r["status"] for r in ui["spec"]["rows"]] == ["Published", "Awarded", "Under evaluation"]
    assert result.structured_content == ui["spec"]
