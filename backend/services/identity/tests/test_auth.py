from datetime import timedelta

from identity_service.config import get_settings
from identity_service.crypto import token_hash
from identity_service.models import RefreshToken
from sqlalchemy import update
from tenderhub_common.demo import DEMO_PASSWORD

from .conftest import STRONG, last_event, login, refresh_cookie, register_verified, token_from, unique_email


async def test_public_config(client):
    r = await client.get("/public/config")
    assert r.status_code == 200
    assert r.json() == {"app_name": "TenderHub", "self_registration": True, "email_verification_required": True}


async def test_register_verify_login_me(client, redis):
    email = unique_email("vendor")
    r = await client.post(
        "/auth/register",
        json={
            "email": email,
            "password": STRONG,
            "full_name": "Asha Rao",
            "organization_name": "Rao Builders",
            "gstin": "27abcde1234f1z5",
            "state_code": "mh",
        },
    )
    assert r.status_code == 201 and r.json()["verification_required"] is True
    r = await client.post("/auth/login", json={"email": email, "password": STRONG})
    assert r.status_code == 403 and r.json()["error"]["code"] == "email_not_verified"
    event = await last_event(redis, "user.registered", email)
    assert event["verify_url"].startswith("http://localhost:5173/verify-email?token=")
    assert (await client.post("/auth/verify-email", json={"token": token_from(event["verify_url"])})).status_code == 200
    again = await client.post("/auth/verify-email", json={"token": token_from(event["verify_url"])})
    assert again.status_code == 400 and again.json()["error"]["code"] == "invalid_token"

    session = await login(client, email.upper(), STRONG)
    assert session["token_type"] == "bearer" and session["expires_in"] == 900
    me = (await client.get("/me", headers=session["headers"])).json()
    assert me["email"] == email and me["roles"] == [{"key": "bidder", "name": "Bidder"}]
    assert me["organization"]["type"] == "vendor" and me["organization"]["name"] == "Rao Builders"
    assert "bid.submit" in me["permissions"] and me["features"]["ai_chat"] is True
    assert me["is_super_admin"] is False and me["email_verified"] is True


async def test_register_rules(client):
    weak = await client.post(
        "/auth/register",
        json={"email": unique_email(), "password": "abcdefghij", "full_name": "A B", "organization_name": "X Co"},
    )
    assert weak.status_code == 422 and weak.json()["error"]["code"] == "weak_password"
    assert "abcdefghij" not in weak.text  # the submitted password is never echoed
    dup = await client.post(
        "/auth/register",
        json={"email": "admin@demo.example", "password": STRONG, "full_name": "A B", "organization_name": "X Co"},
    )
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "email_taken"
    bad = await client.post(
        "/auth/register",
        json={"email": unique_email(), "password": STRONG, "full_name": "A B", "organization_name": "X", "extra": 1},
    )
    assert bad.status_code == 422


async def test_refresh_rotation_reuse_and_logout(client, redis):
    session = await register_verified(client, redis, unique_email("refresh"))
    first = session["cookie"]
    r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={first}"})
    assert r.status_code == 200
    second = refresh_cookie(r)
    assert second != first and r.json()["access_token"]
    # The other tab used the old cookie a moment later: access token only, no new cookie.
    r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={first}"})
    assert r.status_code == 200 and not r.headers.get_list("set-cookie")
    # Outside the grace window, reuse revokes the whole family.
    settings = get_settings()
    settings.refresh_reuse_grace_seconds = 0
    try:
        r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={first}"})
        assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_token"
        assert "th_refresh=" in r.headers["set-cookie"] and "Max-Age=0" in r.headers["set-cookie"]
        r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={second}"})
        assert r.status_code == 401
    finally:
        settings.refresh_reuse_grace_seconds = 20
    fresh = await login(client, session["user"]["email"], STRONG)
    r = await client.post("/auth/logout", headers={"Cookie": f"th_refresh={fresh['cookie']}"})
    assert r.status_code == 204
    r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={fresh['cookie']}"})
    assert r.status_code == 401
    assert (await client.post("/auth/refresh")).json()["error"]["code"] == "unauthorized"


async def test_a_session_unused_for_an_hour_signs_out(client, redis):
    session = await register_verified(client, redis, unique_email("idle"))
    assert session["idle_timeout_seconds"] == 60 * 60
    cookie = session["cookie"]
    # Renewed within the hour: still signed in.
    r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={cookie}"})
    assert r.status_code == 200 and r.json()["idle_timeout_seconds"] == 3600
    cookie = refresh_cookie(r)
    # Nobody renewed it for 61 minutes (a closed tab, a sleeping laptop): the session ends.
    async with client._transport.app.state.db.sessionmaker() as db:  # type: ignore[attr-defined]
        await db.execute(
            update(RefreshToken)
            .where(RefreshToken.token_hash == token_hash(cookie))
            .values(created_at=RefreshToken.created_at - timedelta(minutes=61))
        )
        await db.commit()
    r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={cookie}"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_idle"
    assert "Max-Age=0" in r.headers["set-cookie"]
    event = await last_event(redis, "auth.session_ended")
    assert event["reason"] == "idle"
    # The whole session is over, not just that token.
    r = await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={cookie}"})
    assert r.status_code == 401


async def test_cookie_attributes(client):
    r = await client.post("/auth/login", json={"email": "viewer@demo.example", "password": DEMO_PASSWORD})
    cookie = r.headers["set-cookie"]
    assert "HttpOnly" in cookie and "Path=/api/auth" in cookie and "SameSite=strict" in cookie
    assert "Secure" not in cookie  # only in prod


async def test_lockout_after_five_failures(client, redis):
    email = unique_email("lock")
    await register_verified(client, redis, email)
    for _ in range(4):
        r = await client.post("/auth/login", json={"email": email, "password": "Wrong!Passw0rd"})
        assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"
    r = await client.post("/auth/login", json={"email": email, "password": "Wrong!Passw0rd"})
    assert r.status_code == 429 and r.json()["error"]["code"] == "account_locked"
    r = await client.post("/auth/login", json={"email": email, "password": STRONG})
    assert r.status_code == 429
    failures = [e for _i, e in await redis.xrange("tenderhub:events") if '"auth.login_failed"' in e["payload"]]
    assert failures and STRONG not in str(failures) and "Wrong!" not in str(failures)


async def test_unknown_user_login(client):
    r = await client.post("/auth/login", json={"email": unique_email("ghost"), "password": STRONG})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"


async def test_forgot_and_reset_password(client, redis):
    email = unique_email("reset")
    session = await register_verified(client, redis, email)
    r = await client.post("/auth/forgot-password", json={"email": email})
    assert r.status_code == 202
    assert (await client.post("/auth/forgot-password", json={"email": unique_email("none")})).status_code == 202
    token = token_from((await last_event(redis, "user.password_reset_requested", email))["reset_url"])
    weak = await client.post("/auth/reset-password", json={"token": token, "password": "short"})
    assert weak.status_code == 422
    r = await client.post("/auth/reset-password", json={"token": token, "password": "N3w!Password99"})
    assert r.status_code == 200
    # Old sessions are signed out, the token is single use, and the new password works.
    assert (
        await client.post("/auth/refresh", headers={"Cookie": f"th_refresh={session['cookie']}"})
    ).status_code == 401
    assert (
        await client.post("/auth/reset-password", json={"token": token, "password": "N3w!Password98"})
    ).status_code == 400
    await login(client, email, "N3w!Password99")


async def test_super_admin_bootstrap(client, owner):
    me = owner["user"]
    assert me["is_super_admin"] is True and me["organization"]["type"] == "platform"
    assert me["roles"][0]["key"] == "super_admin" and "admin.admins.manage" in me["permissions"]
    nav = (await client.get("/me/navigation", headers=owner["headers"])).json()
    admin = next(g for g in nav["groups"] if g["key"] == "admin")
    assert {"admin_admins", "admin_features", "admin_menus"} <= {i["key"] for i in admin["items"]}


async def test_demo_users_and_profile(client):
    officer = await login(client, "officer@demo.example")
    assert officer["user"]["roles"][0]["key"] == "procurement_officer"
    assert officer["user"]["organization"]["type"] == "buyer" and officer["user"]["organization"]["is_demo"]
    r = await client.patch("/me", headers=officer["headers"], json={"designation": "Superintending Engineer"})
    assert r.status_code == 200 and r.json()["designation"] == "Superintending Engineer"
    r = await client.post(
        "/me/change-password",
        headers=officer["headers"],
        json={"current_password": "wrong", "new_password": "N3w!Password99"},
    )
    assert r.status_code == 400
    sessions = (await client.get("/me/sessions", headers=officer["headers"])).json()
    assert sessions and {"id", "current", "user_agent"} <= set(sessions[0])
    r = await client.delete(f"/me/sessions/{sessions[0]['id']}", headers=officer["headers"])
    assert r.status_code == 204
    assert (await client.get("/me")).status_code == 401
