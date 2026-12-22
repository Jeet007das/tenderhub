import jwt
import pytest
from identity_service.logic import guard_last_super_admin
from identity_service.models import User
from tenderhub_common.demo import MH_PWD, PLATFORM_ORG, VENDOR_ORGS
from tenderhub_common.errors import AppError
from tenderhub_common.features import FeatureGate
from tenderhub_common.testing import test_keys as signing_keys

from .conftest import INTERNAL, STRONG, last_event, login, token_from, unique_email

SAHYADRI = VENDOR_ORGS[0].id


async def test_invite_accept_flow(client, redis):
    admin = await login(client, "admin@demo.example")
    email = unique_email("invitee")
    r = await client.post(
        "/admin/users/invite",
        headers=admin["headers"],
        json={"email": email, "full_name": "New Bidder", "role_keys": ["bidder"], "organization_id": str(SAHYADRI)},
    )
    assert r.status_code == 201, r.text
    user = r.json()
    assert user["status"] == "invited" and user["organization"]["id"] == str(SAHYADRI)
    event = await last_event(redis, "user.invited", email)
    assert event["invite_url"].startswith("http://localhost:5173/accept-invite?token=")
    assert event["invited_by_name"] == "Priya Nair" and event["role_names"] == ["Bidder"]
    token = token_from(event["invite_url"])
    info = (await client.get(f"/invitations/{token}")).json()
    assert info["email"] == email and info["organization_name"] == VENDOR_ORGS[0].name
    r = await client.post(f"/invitations/{token}/accept", json={"full_name": "Nina Bidder", "password": STRONG})
    assert r.status_code == 200 and r.json()["user"]["status"] == "active"
    assert (await client.get(f"/invitations/{token}")).status_code == 404
    dup = await client.post(
        "/admin/users/invite",
        headers=admin["headers"],
        json={"email": email, "role_keys": ["bidder"], "organization_id": str(SAHYADRI)},
    )
    assert dup.status_code == 409


async def test_escalation_rules(client):
    admin = await login(client, "admin@demo.example")
    h = admin["headers"]
    base = {"email": unique_email(), "organization_id": str(PLATFORM_ORG.id)}
    for roles in (["admin"], ["super_admin"]):
        r = await client.post("/admin/users/invite", headers=h, json=base | {"role_keys": roles})
        assert r.status_code == 403, roles
    r = await client.post("/admin/users/invite", headers=h, json=base | {"role_keys": ["no_such_role"]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_role"
    # Admins can't onboard admins (admin.admins.manage is super-admin only by default).
    r = await client.post("/admin/admins/invite", headers=h, json={"email": unique_email(), "role_key": "admin"})
    assert r.status_code == 403
    # Nobody edits themselves through the admin API.
    r = await client.patch(f"/admin/users/{admin['user']['id']}", headers=h, json={"status": "suspended"})
    assert r.status_code == 403
    # Role rules: admin role is super-admin only; no new role at or above own level; no granting unheld permissions.
    assert (await client.patch("/admin/roles/admin", headers=h, json={"name": "Boss"})).status_code == 403
    assert (await client.patch("/admin/roles/super_admin", headers=h, json={"name": "Xx"})).status_code == 403
    r = await client.post("/admin/roles", headers=h, json={"key": "too_high", "name": "Too high", "level": 95})
    assert r.status_code == 403
    r = await client.post(
        "/admin/roles", headers=h, json={"key": "sneaky", "name": "Sneaky", "permissions": ["admin.admins.manage"]}
    )
    assert r.status_code == 403
    officer = await login(client, "officer@demo.example")
    r = await client.post("/admin/users/invite", headers=officer["headers"], json=base | {"role_keys": ["viewer"]})
    assert r.status_code == 403 and r.json()["error"]["details"] == {"required": ["admin.users.manage"]}
    assert (await client.get("/admin/users", headers=officer["headers"])).status_code == 403


async def test_admin_manages_users(client):
    admin = await login(client, "admin@demo.example")
    h = admin["headers"]
    r = await client.get("/admin/users", headers=h, params={"q": "demo.example", "page_size": 50})
    page = r.json()
    assert r.status_code == 200 and page["total"] >= 7 and page["page_size"] == 50
    assert (await client.get("/admin/users", headers=h, params={"role": "bidder"})).json()["total"] >= 2
    viewer = await login(client, "viewer@demo.example")
    vid = viewer["user"]["id"]
    r = await client.patch(f"/admin/users/{vid}", headers=h, json={"role_keys": ["viewer", "evaluator"]})
    assert r.status_code == 200 and {x["key"] for x in r.json()["roles"]} == {"viewer", "evaluator"}
    r = await client.patch(f"/admin/users/{vid}", headers=h, json={"status": "suspended"})
    assert r.status_code == 200 and r.json()["status"] == "suspended"
    r = await client.post("/auth/login", json={"email": "viewer@demo.example", "password": "Tender@2026!"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "account_suspended"
    r = await client.patch(f"/admin/users/{vid}", headers=h, json={"status": "active", "role_keys": ["viewer"]})
    assert r.status_code == 200 and r.json()["status"] == "active"
    r = await client.post(f"/admin/users/{vid}/send-password-reset", headers=h)
    assert r.status_code == 200
    lookup = await client.get("/organizations/lookup", headers=h, params={"q": "Sahyadri", "type": "vendor"})
    assert lookup.json()[0]["id"] == str(SAHYADRI)


async def test_super_admin_onboards_admins(client, redis, owner):
    h = owner["headers"]
    email = unique_email("newadmin")
    r = await client.post("/admin/admins/invite", headers=h, json={"email": email, "role_key": "admin"})
    assert r.status_code == 201 and r.json()["organization"]["id"] == str(PLATFORM_ORG.id)
    token = token_from((await last_event(redis, "user.invited", email))["invite_url"])
    await client.post(f"/invitations/{token}/accept", json={"full_name": "New Admin", "password": STRONG})
    admins = (await client.get("/admin/admins", headers=h)).json()
    assert {"owner@platform.example", "admin@demo.example", email} <= {a["email"] for a in admins}
    auditor = await login(client, "auditor@demo.example")
    r = await client.post(f"/admin/admins/{auditor['user']['id']}/promote", headers=h, json={"role_key": "admin"})
    assert r.status_code == 200 and "admin" in {x["key"] for x in r.json()["roles"]}
    r = await client.delete(f"/admin/admins/{auditor['user']['id']}", headers=h)
    assert r.status_code == 200 and {x["key"] for x in r.json()["roles"]} == {"auditor"}
    assert (await client.delete(f"/admin/admins/{owner['user']['id']}", headers=h)).status_code == 403


async def test_last_super_admin_guard(client):
    async with client._transport.app.state.db.sessionmaker() as session:  # type: ignore[attr-defined]
        owner = (await session.execute(User.__table__.select().where(User.email == "owner@platform.example"))).first()
        user = await session.get(User, owner.id)
        with pytest.raises(AppError) as exc:
            await guard_last_super_admin(session, user, losing_super=True)
        assert exc.value.code == "last_super_admin"


async def test_roles_and_permissions(client, owner):
    admin = await login(client, "admin@demo.example")
    h = admin["headers"]
    perms = (await client.get("/admin/permissions", headers=h)).json()
    assert perms[0]["module"] == "Dashboard" and sum(len(m["permissions"]) for m in perms) >= 35
    r = await client.post(
        "/admin/roles",
        headers=h,
        json={"key": "tender_reviewer", "name": "Tender reviewer", "permissions": ["tender.view", "dashboard.view"]},
    )
    assert r.status_code == 201 and r.json()["level"] == 20 and r.json()["is_system"] is False
    r = await client.patch("/admin/roles/tender_reviewer", headers=h, json={"permissions": ["tender.view"]})
    assert r.json()["permissions"] == ["tender.view"]
    roles = (await client.get("/admin/roles", headers=h)).json()
    assert roles[0]["key"] == "super_admin" and any(x["key"] == "tender_reviewer" for x in roles)
    assert (await client.delete("/admin/roles/bidder", headers=h)).status_code == 409
    assert (await client.delete("/admin/roles/tender_reviewer", headers=h)).status_code == 204
    r = await client.patch("/admin/roles/admin", headers=owner["headers"], json={"description": "Runs the platform"})
    assert r.status_code == 200


async def test_menus_features_and_navigation(client, owner):
    admin = await login(client, "admin@demo.example")
    bidder = await login(client, "bidder@demo.example")
    h = admin["headers"]

    def keys(nav):
        return {i["key"] for g in nav["groups"] for i in g["items"]}

    before = keys((await client.get("/me/navigation", headers=bidder["headers"])).json())
    assert {"dashboard", "explore", "bids", "assistant", "calendar"} <= before and "admin_users" not in before

    assert (await client.patch("/admin/menus/calendar", headers=h, json={"is_visible": False})).status_code == 200
    r = await client.patch("/admin/menus/watchlist", headers=h, json={"role_keys": ["procurement_officer"]})
    assert r.json()["role_keys"] == ["procurement_officer"]
    r = await client.patch("/admin/menus/explore", headers=h, json={"label": "Find tenders", "group": "overview"})
    assert r.json()["label"] == "Find tenders" and r.json()["group"] == "overview"
    assert (await client.patch("/admin/menus/explore", headers=h, json={"group": "nope"})).status_code == 422

    flags = (await client.patch("/admin/features/ai_chat", headers=h, json={"enabled": False})).json()
    assert flags["enabled"] is False and flags["updated_by_email"] == "admin@demo.example"
    gate: FeatureGate = client._transport.app.state.features  # type: ignore[attr-defined]
    gate._loaded_at = 0
    assert await gate.allows("ai_chat", None) is False

    nav = (await client.get("/me/navigation", headers=bidder["headers"])).json()
    after = keys(nav)
    assert "calendar" not in after and "watchlist" not in after and "assistant" not in after
    assert any(i["label"] == "Find tenders" for g in nav["groups"] if g["key"] == "overview" for i in g["items"])
    me = (await client.get("/me", headers=bidder["headers"])).json()
    assert me["features"]["ai_chat"] is False

    # Lockout protection: hidden admin menus stay visible to a super admin only.
    await client.patch("/admin/menus/admin_menus", headers=h, json={"is_visible": False})
    assert "admin_menus" in keys((await client.get("/me/navigation", headers=owner["headers"])).json())
    assert "admin_menus" not in keys((await client.get("/me/navigation", headers=h)).json())

    order = await client.put(
        "/admin/menus/order", headers=h, json={"items": [{"key": "bids", "group": "bidding", "sort_order": 5}]}
    )
    assert order.status_code == 200 and next(i for i in order.json()["items"] if i["key"] == "bids")["sort_order"] == 5

    # Role-restricted feature, then restore defaults.
    r = await client.patch("/admin/features/ai_chat", headers=h, json={"enabled": True, "role_keys": ["bidder"]})
    assert r.json()["role_keys"] == ["bidder"]
    officer = await login(client, "officer@demo.example")
    assert (await client.get("/me", headers=officer["headers"])).json()["features"]["ai_chat"] is False
    await client.patch("/admin/features/ai_chat", headers=h, json={"role_keys": []})
    reset = await client.post("/admin/menus/reset", headers=h)
    assert reset.status_code == 200
    assert all(i["is_visible"] and not i["role_keys"] for i in reset.json()["items"])
    features = (await client.get("/admin/features", headers=h)).json()
    assert next(f for f in features if f["key"] == "separation_of_duties")["enabled"] is False


async def test_api_tokens_and_exchange(client):
    bidder = await login(client, "bidder@demo.example")
    h = bidder["headers"]
    r = await client.post("/tokens", headers=h, json={"name": "Claude Desktop", "expires_in_days": 30})
    assert r.status_code == 201
    created = r.json()
    assert created["token"].startswith("th_pat_") and created["prefix"] == created["token"][:12]
    listed = (await client.get("/tokens", headers=h)).json()
    assert listed[0]["id"] == created["id"] and "token" not in listed[0]

    r = await client.post("/internal/tokens/exchange", headers=INTERNAL, json={"token": created["token"]})
    assert r.status_code == 200
    _, public_pem, _ = signing_keys()
    claims = jwt.decode(r.json()["access_token"], public_pem, algorithms=["RS256"], audience="tenderhub")
    assert claims["via"] == "api_token" and claims["email"] == "bidder@demo.example" and r.json()["expires_in"] == 300
    assert (await client.post("/internal/tokens/exchange", json={"token": created["token"]})).status_code == 401
    bad = await client.post("/internal/tokens/exchange", headers=INTERNAL, json={"token": "th_pat_notarealtoken"})
    assert bad.status_code == 401

    admin = await login(client, "admin@demo.example")
    await client.patch("/admin/features/mcp_access", headers=admin["headers"], json={"enabled": False})
    client._transport.app.state.features._loaded_at = 0  # type: ignore[attr-defined]
    r = await client.post("/tokens", headers=h, json={"name": "Blocked"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_disabled"
    r = await client.post("/internal/tokens/exchange", headers=INTERNAL, json={"token": created["token"]})
    assert r.status_code == 403
    await client.patch("/admin/features/mcp_access", headers=admin["headers"], json={"enabled": True})
    client._transport.app.state.features._loaded_at = 0  # type: ignore[attr-defined]

    assert (await client.delete(f"/tokens/{created['id']}", headers=h)).status_code == 204
    r = await client.post("/internal/tokens/exchange", headers=INTERNAL, json={"token": created["token"]})
    assert r.status_code == 401
    viewer = await login(client, "viewer@demo.example")
    assert (await client.get("/tokens", headers=viewer["headers"])).status_code == 403


async def test_internal_routes(client):
    officer = await login(client, "officer@demo.example")
    uid = officer["user"]["id"]
    assert (await client.get(f"/internal/users/{uid}")).status_code == 401
    r = await client.get(f"/internal/users/{uid}", headers=INTERNAL)
    assert r.json()["role_keys"] == ["procurement_officer"] and r.json()["organization_id"] == str(MH_PWD.id)
    batch = await client.post("/internal/users/batch", headers=INTERNAL, json={"ids": [uid]})
    assert len(batch.json()) == 1
    members = await client.get(
        f"/internal/organizations/{MH_PWD.id}/members", headers=INTERNAL, params={"permission": "bid.evaluate"}
    )
    assert [m["email"] for m in members.json()] == ["evaluator@demo.example"]
    org = (await client.get(f"/internal/organizations/{MH_PWD.id}", headers=INTERNAL)).json()
    assert org["type"] == "buyer" and org["member_count"] >= 2
    flags = (await client.get("/internal/features", headers=INTERNAL)).json()
    assert flags["separation_of_duties"] == {"enabled": False, "roles": []}


async def test_organizations(client):
    bidder = await login(client, "bidder@demo.example")
    h = bidder["headers"]
    mine = (await client.get("/me/organization", headers=h)).json()
    assert mine["id"] == str(SAHYADRI) and mine["is_demo"] is True
    bad = await client.patch("/me/organization", headers=h, json={"domains": ["not-a-domain"]})
    assert bad.status_code == 422
    r = await client.patch(
        "/me/organization",
        headers=h,
        json={"domains": ["civil-works", "housing"], "states_served": ["MH", "GA"], "msme": True, "pan": "abcde1234f"},
    )
    assert r.status_code == 200 and r.json()["pan"] == "ABCDE1234F" and r.json()["msme"] is True
    viewer = await login(client, "viewer@demo.example")
    assert (await client.patch("/me/organization", headers=viewer["headers"], json={"city": "Pune"})).status_code == 403

    admin = await login(client, "admin@demo.example")
    page = (await client.get("/admin/organizations", headers=admin["headers"], params={"type": "vendor"})).json()
    assert page["total"] >= 24 and all(o["type"] == "vendor" for o in page["items"])
    r = await client.post(
        "/admin/organizations",
        headers=admin["headers"],
        json={"name": "Municipal Corporation, Pune", "type": "buyer", "state_code": "MH", "domains": ["smart-city"]},
    )
    assert r.status_code == 201
    r = await client.patch(f"/admin/organizations/{r.json()['id']}", headers=admin["headers"], json={"city": "Pune"})
    assert r.json()["city"] == "Pune"


async def test_audit_events_published(client, redis):
    events = [e for _i, e in await redis.xrange("tenderhub:events") if e["type"] == "audit.recorded"]
    actions = {e["payload"].split('"action": "', 1)[1].split('"', 1)[0] for e in events}
    assert {
        "auth.login",
        "user.invited",
        "feature.updated",
        "menu.updated",
        "role.created",
        "api_token.created",
    } <= actions
    assert "Tender@2026!" not in str(events) and STRONG not in str(events)
