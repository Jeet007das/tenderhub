"""End-to-end smoke test against a running stack (./dev.sh). Uses demo accounts only; never prints tokens.

Usage (from backend/):  .venv/bin/python scripts/smoke.py [--base http://127.0.0.1:9000] [--only identity,tender,...]
"""

from __future__ import annotations

import argparse
import sys
import time
from collections.abc import Callable

import httpx

PASSWORD = "Tender@2026!"  # noqa: S105 - the published demo-account password
RESULTS: list[tuple[str, bool, str]] = []
_TOKENS: dict[str, str] = {}


def check(name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  — ' + detail if detail and not ok else ''}")
    return ok


class Client:
    def __init__(self, base: str) -> None:
        self.http = httpx.Client(base_url=base, timeout=240)
        self.token: str | None = None

    def login(self, email: str, *, fresh: bool = False) -> dict:
        # Reuse tokens across suites: the gateway allows only 10 logins per minute per IP.
        if not fresh and email in _TOKENS:
            self.token = _TOKENS[email]
            return {"access_token": self.token, "cached": True}
        r = self.http.post("/api/auth/login", json={"email": email, "password": PASSWORD})
        if r.status_code != 200:
            raise RuntimeError(f"login {email}: {r.status_code} {r.text[:200]}")
        data = r.json()
        self.token = _TOKENS[email] = data["access_token"]
        return data

    def h(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}

    def get(self, path: str, **kw) -> httpx.Response:
        return self.http.get(path, headers=self.h(), **kw)

    def post(self, path: str, **kw) -> httpx.Response:
        return self.http.post(path, headers=self.h(), **kw)

    def put(self, path: str, **kw) -> httpx.Response:
        return self.http.put(path, headers=self.h(), **kw)

    def patch(self, path: str, **kw) -> httpx.Response:
        return self.http.patch(path, headers=self.h(), **kw)

    def delete(self, path: str, **kw) -> httpx.Response:
        return self.http.delete(path, headers=self.h(), **kw)


def s(r: httpx.Response) -> str:
    return f"{r.status_code} {r.text[:300]}"


def identity(base: str) -> None:
    c = Client(base)
    r = c.http.get("/api/public/config")
    check("public config", r.status_code == 200, s(r))
    bad = c.http.post("/api/auth/login", json={"email": "admin@demo.example", "password": "wrong-password-1"})
    check("bad password rejected", bad.status_code == 401, s(bad))
    data = c.login("admin@demo.example", fresh=True)
    check("admin login", "access_token" in data and "th_refresh" in c.http.cookies, str(list(data)))
    r = c.get("/api/me")
    check("me", r.status_code == 200 and r.json()["email"] == "admin@demo.example", s(r))
    nav = c.get("/api/me/navigation")
    ok = nav.status_code == 200
    check("admin navigation", ok, s(nav))
    if ok:
        keys = {m["key"] for g in nav.json()["groups"] for m in g["items"]}
        check("admin sees admin menus", "admin_users" in keys and "admin_features" in keys, str(sorted(keys)))
    r = c.post("/api/auth/refresh")
    check("refresh rotates", r.status_code == 200 and "access_token" in r.json(), s(r))
    c.token = r.json().get("access_token", c.token)
    for path in [
        "/api/admin/users",
        "/api/admin/roles",
        "/api/admin/permissions",
        "/api/admin/menus",
        "/api/admin/features",
        "/api/admin/organizations",
        "/api/admin/audit",
        "/api/system/health",
    ]:
        r = c.get(path)
        check(f"admin GET {path}", r.status_code == 200, s(r))
    health = c.get("/api/system/health")
    if health.status_code == 200:
        down = [x["name"] for x in health.json()["services"] if x["status"] != "up"]
        print(f"      services down: {down or 'none'}")

    # Role isolation.
    v = Client(base)
    v.login("viewer@demo.example")
    r = v.get("/api/admin/users")
    check("viewer blocked from admin users", r.status_code == 403, s(r))
    nav = v.get("/api/me/navigation").json()
    keys = {m["key"] for g in nav["groups"] for m in g["items"]}
    check("viewer has no admin menus", not any(k.startswith("admin_") for k in keys), str(sorted(keys)))
    r = v.http.get("/api/internal/users/x")
    check("gateway blocks /internal", r.status_code in (403, 404), s(r))

    # Feature toggle round trip: turn watchlist off, check bidder's navigation, turn it back on.
    b = Client(base)
    b.login("bidder@demo.example")
    before = {m["key"] for g in b.get("/api/me/navigation").json()["groups"] for m in g["items"]}
    r = c.patch("/api/admin/features/watchlist", json={"enabled": False})
    check("admin disables watchlist", r.status_code == 200, s(r))
    time.sleep(3.5)
    after = {m["key"] for g in b.get("/api/me/navigation").json()["groups"] for m in g["items"]}
    check(
        "watchlist menu hidden when feature off",
        "watchlist" in before and "watchlist" not in after,
        f"before={'watchlist' in before} after={'watchlist' in after}",
    )
    r = c.patch("/api/admin/features/watchlist", json={"enabled": True})
    check("admin re-enables watchlist", r.status_code == 200, s(r))


def tender(base: str) -> None:
    c = Client(base)
    c.login("bidder@demo.example")
    r = c.get("/api/meta/states")
    check("meta states", r.status_code == 200 and len(r.json()) == 36, s(r))
    r = c.get("/api/tenders/search", params={"q": "road", "page_size": 5})
    check("search 'road'", r.status_code == 200 and r.json()["total"] > 0, s(r))
    r2 = c.get("/api/tenders/search", params={"q": "contruction", "page_size": 5})
    check("typo-tolerant search contruction", r2.status_code == 200 and r2.json()["total"] > 0, s(r2))
    r = c.get("/api/tenders/search", params={"states": "MH", "statuses": "published", "page_size": 5})
    check("faceted search MH/published", r.status_code == 200, s(r))
    items = r.json().get("items", []) if r.status_code == 200 else []
    if items:
        tid = items[0]["id"]
        d = c.get(f"/api/tenders/{tid}")
        check("tender detail", d.status_code == 200 and d.json()["id"] == tid, s(d))
    for path in [
        "/api/meta/domains",
        "/api/meta/enums",
        "/api/tenders/suggest?q=wat",
        "/api/metrics/overview",
        "/api/metrics/by-state",
        "/api/metrics/by-domain",
        "/api/metrics/timeline",
        "/api/metrics/status",
        "/api/metrics/closing-soon",
        "/api/metrics/bidder",
        "/api/calendar",
        "/api/watchlist",
        "/api/saved-searches",
        "/api/bids/mine",
        "/api/recommendations",
    ]:
        r = c.get(path)
        check(f"bidder GET {path}", r.status_code == 200, s(r))
    o = Client(base)
    o.login("officer@demo.example")
    r = o.get("/api/tenders/mine")
    check("officer manage list", r.status_code == 200, s(r))


def ai(base: str) -> None:
    c = Client(base)
    c.login("bidder@demo.example")
    r = c.get("/api/ai/models")
    check("ai models", r.status_code == 200 and len(r.json()) > 0, s(r))
    r = c.post("/api/ai/chat/sessions", json={"title": "smoke"})
    check("create chat session", r.status_code in (200, 201), s(r))
    if r.status_code in (200, 201):
        sid = r.json()["id"]
        events: list[str] = []
        with c.http.stream(
            "POST",
            f"/api/ai/chat/sessions/{sid}/messages",
            headers=c.h(),
            json={"content": "What is the minimum bid submission period under GFR 2017?"},
        ) as resp:
            check("chat stream opens", resp.status_code == 200, str(resp.status_code))
            for line in resp.iter_lines():
                if line.startswith("event:"):
                    events.append(line.split(":", 1)[1].strip())
        check("chat stream completes", "done" in events, str(events[-5:]))
    r = c.get("/api/ai/search", params={"q": "hospital equipment supply"})
    check("smart search", r.status_code == 200 and len(r.json()["items"]) > 0, s(r))
    a = Client(base)
    a.login("admin@demo.example")
    r = a.get("/api/ai/kb/stats")
    check("kb stats", r.status_code == 200, s(r))


def mcp(base: str) -> None:
    c = Client(base)
    c.login("bidder@demo.example")
    hdr = {**c.h(), "Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
    init = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "smoke", "version": "1"},
        },
    }
    r = c.http.post("/mcp", headers=hdr, json=init)
    check("mcp initialize", r.status_code == 200, s(r))
    r = c.http.post("/mcp", headers=hdr, json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
    ok = r.status_code == 200
    check("mcp tools/list", ok, s(r))
    a = Client(base)
    a.login("admin@demo.example")
    r = a.get("/api/mcp-tools")
    check("admin tool builder list", r.status_code == 200, s(r))


def documents(base: str) -> None:
    c = Client(base)
    c.login("bidder@demo.example")
    files = {"file": ("note.pdf", b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "application/pdf")}
    r = c.post("/api/documents", files=files, data={"kind": "org_document"})
    check("upload pdf", r.status_code in (200, 201), s(r))
    if r.status_code in (200, 201):
        did = r.json()["id"]
        u = c.get(f"/api/documents/{did}/url")
        check("signed url", u.status_code == 200, s(u))
        if u.status_code == 200:
            url = u.json()["url"]
            g = httpx.get(url if url.startswith("http") else base + url, timeout=30)
            check("download via signed url (no auth)", g.status_code == 200 and g.content.startswith(b"%PDF"), s(g))
        d = c.delete(f"/api/documents/{did}")
        check("delete document", d.status_code in (200, 204), s(d))
    r = c.post(
        "/api/documents",
        files={"file": ("x.pdf", b"MZ\x90\x00not a pdf", "application/pdf")},
        data={"kind": "org_document"},
    )
    check("spoofed file rejected", r.status_code in (415, 422), s(r))


def workflow(base: str) -> None:
    """Officer creates and publishes a tender; bidder watches, asks, bids, withdraws; officer cancels it."""
    from datetime import UTC, datetime, timedelta

    off, bid = Client(base), Client(base)
    off.login("officer@demo.example")
    bid.login("bidder@demo.example")
    end = datetime.now(UTC) + timedelta(days=30)
    body = {
        "title": f"Smoke test: construction of culvert {int(time.time())}",
        "summary": "Created by the smoke test; cancelled at the end.",
        "description": "Construction of a box culvert with approaches, as per drawings and specifications.",
        "state_code": "MH",
        "district": "Pune",
        "domain_key": "civil-works",
        "category": "Bridges & Flyovers",
        "procurement_category": "works",
        "tender_type": "open",
        "form_of_contract": "item_rate",
        "covers": 2,
        "evaluation_method": "l1",
        "estimated_value": 11_800_000,
        "emd_amount": 236_000,
        "bid_validity_days": 120,
        "period_of_work_days": 365,
        "bid_submission_end": end.isoformat(),
        "bid_opening_at": (end + timedelta(hours=2)).isoformat(),
        "contact_email": "officer@demo.example",
        "mse_preference": True,
        "emd_exempt_allowed": True,
        "eligibility": [{"id": "fin-1", "type": "financial", "description": "Turnover ≥ 1 Cr", "mandatory": True}],
        "boq": [
            {"line_no": 1, "description": "RCC M25", "unit": "Cum", "quantity": 100, "estimated_rate": 50_000},
            {"line_no": 2, "description": "Steel Fe500D", "unit": "MT", "quantity": 10, "estimated_rate": 500_000},
        ],
    }
    r = off.post(
        "/api/tenders",
        json={
            **body,
            "bid_submission_end": (datetime.now(UTC) + timedelta(days=5)).isoformat(),
            "bid_opening_at": (datetime.now(UTC) + timedelta(days=5, hours=2)).isoformat(),
        },
    )
    check("officer creates draft", r.status_code == 201, s(r))
    if r.status_code != 201:
        return
    tid = r.json()["id"]
    r = off.post(f"/api/tenders/{tid}/publish")
    fields = [d.get("field") for d in (r.json().get("error", {}).get("details") or [])] if r.status_code == 422 else []
    check("GFR check blocks a 5-day bid period", r.status_code == 422 and "bid_submission_end" in fields, s(r))
    r = off.patch(
        f"/api/tenders/{tid}",
        json={"bid_submission_end": body["bid_submission_end"], "bid_opening_at": body["bid_opening_at"]},
    )
    check("officer fixes dates", r.status_code == 200, s(r))
    r = off.post(f"/api/tenders/{tid}/publish")
    check("officer publishes", r.status_code == 200 and r.json()["tender"]["status"] == "published", s(r))
    time.sleep(1)
    r = bid.get("/api/tenders/search", params={"q": body["title"][:40]})
    check("bidder finds it in search", r.status_code == 200 and any(i["id"] == tid for i in r.json()["items"]), s(r))
    r = bid.post(f"/api/tenders/{tid}/watch")
    check("bidder watches", r.status_code == 200 and r.json()["is_watched"] is True, s(r))
    r = bid.post(f"/api/tenders/{tid}/clarifications", json={"question": "Is a site visit mandatory before bidding?"})
    check("bidder asks clarification", r.status_code in (200, 201), s(r))
    if r.status_code in (200, 201):
        r = off.post(
            f"/api/clarifications/{r.json()['id']}/answer",
            json={"answer": "No, but it is recommended.", "is_public": True},
        )
        check("officer answers clarification", r.status_code == 200, s(r))
    r = bid.post(f"/api/tenders/{tid}/bids")
    check("bidder starts a draft bid", r.status_code == 200 and r.json()["status"] == "draft", s(r))
    if r.status_code == 200:
        bid_id = r.json()["id"]
        r = bid.post(f"/api/bids/{bid_id}/submit")
        check("incomplete bid rejected", r.status_code == 422, s(r))
        patch = {
            "technical": {"compliance": [{"criterion_id": "fin-1", "complies": True}], "experience_years": 12},
            "financial": {"items": [{"line_no": 1, "rate": 47_500}, {"line_no": 2, "rate": 475_000}]},
            "emd": {"mode": "online", "reference": "UTR123456", "amount": 236_000},
            "declarations": {"accept_terms": True, "no_blacklisting": True},
        }
        r = bid.patch(f"/api/bids/{bid_id}", json=patch)
        check(
            "bidder fills bid (BOQ priced, GST added)",
            r.status_code == 200 and r.json()["financial"]["total_amount"] == 11_210_000,
            s(r),
        )
        r = bid.post(f"/api/bids/{bid_id}/submit")
        check("bidder submits", r.status_code == 200 and r.json()["status"] == "submitted", s(r))
        r = off.get(f"/api/tenders/{tid}/bids")
        check("bids sealed to buyer before deadline", r.status_code == 409, s(r))
        r = bid.post(f"/api/bids/{bid_id}/withdraw")
        check("bidder withdraws", r.status_code == 200 and r.json()["status"] == "withdrawn", s(r))
    r = off.post(f"/api/tenders/{tid}/cancel", json={"reason": "Smoke test clean-up"})
    check("officer cancels", r.status_code == 200 and r.json()["status"] == "cancelled", s(r))
    time.sleep(2)
    r = bid.get("/api/notifications", params={"page_size": 20})
    kinds = [n["type"] for n in r.json().get("items", [])] if r.status_code == 200 else []
    check("bidder notified (clarification / cancellation)", r.status_code == 200 and len(kinds) > 0, f"{s(r)} {kinds}")


def imports(base: str) -> None:
    """CSV import: preview, list from another portal, re-import as a corrigendum, drafts; then clean up."""
    from datetime import UTC, datetime, timedelta
    from zoneinfo import ZoneInfo

    ist = ZoneInfo("Asia/Kolkata")

    def when(days: int) -> str:
        return (datetime.now(UTC) + timedelta(days=days)).astimezone(ist).strftime("%d-%b-%Y %I:%M %p")

    def upload(c: Client, text: str, *, mode: str = "listing", dry_run: bool = True) -> httpx.Response:
        data = {"mode": mode, "dry_run": str(dry_run).lower(), "source_portal": "Smoke portal"}
        return c.post("/api/tenders/import", files={"file": ("smoke.csv", text.encode(), "text/csv")}, data=data)

    admin, off, bid = Client(base), Client(base), Client(base)
    admin.login("admin@demo.example")
    off.login("officer@demo.example")
    bid.login("bidder@demo.example")
    ref = f"SMOKE/IMPORT/{int(time.time())}"
    header = "Tender Reference Number,Tender Title,Organisation Chain,State,Tender Value in ₹,Bid Submission End Date\n"

    r = admin.get("/api/tenders/import/template.csv")
    check("import template downloads", r.status_code == 200 and "reference_no" in r.text, s(r))
    r = upload(
        admin,
        header + f'{ref},Smoke import listing (test),Smoke Dept,Ladakh,"₹2,50,000",{when(20)}\n'
        f"{ref}-BAD,Bad row,Smoke Dept,Atlantis,ten lakh,soon\n",
    )
    summary = r.json().get("summary", {}) if r.status_code == 200 else {}
    check("preview: 1 new, 1 skipped", (summary.get("create"), summary.get("errors")) == (1, 1), s(r))
    r = upload(bid, header + f"{ref},x,y,LA,1,{when(5)}\n")
    check("bidder can't import", r.status_code == 403, s(r))

    r = upload(
        admin, header + f"{ref},Smoke import listing (test),Smoke Dept,Ladakh,2.5 Lakh,{when(20)}\n", dry_run=False
    )
    rows = r.json().get("rows", []) if r.status_code == 200 else []
    tid = rows[0]["tender_id"] if rows else None
    check("admin imports a listing", r.status_code == 200 and tid is not None, s(r))
    if tid:
        r = bid.get(f"/api/tenders/{tid}")
        d = r.json() if r.status_code == 200 else {}
        check(
            "listing is external: source shown, no bidding here",
            d.get("source") == "import" and d.get("source_portal") == "Smoke portal" and not d["viewer"]["can_bid"],
            s(r),
        )
        r = bid.post(f"/api/tenders/{tid}/bids")
        check("bid on a listing refused", r.status_code == 409 and "external_tender" in r.text, s(r))
        r = upload(
            admin, header + f"{ref},Smoke import listing (test),Smoke Dept,Ladakh,3 Lakh,{when(25)}\n", dry_run=False
        )
        check("re-import updates it", r.status_code == 200 and r.json()["summary"]["update"] == 1, s(r))
        r = bid.get(f"/api/tenders/{tid}")
        check("change recorded as a corrigendum", r.status_code == 200 and len(r.json()["corrigenda"]) == 1, s(r))
        r = admin.post(f"/api/tenders/{tid}/cancel", json={"reason": "Smoke test clean-up"})
        check("clean-up: listing cancelled", r.status_code == 200, s(r))

    r = upload(
        off, "NIT No,Name of Work,State\n" + f"{ref}-D,Smoke import draft (test),MH\n", mode="draft", dry_run=False
    )
    rows = r.json().get("rows", []) if r.status_code == 200 else []
    check("officer imports a draft", r.status_code == 200 and rows and rows[0]["status"] == "draft", s(r))
    if rows and rows[0].get("tender_id"):
        r = off.delete(f"/api/tenders/{rows[0]['tender_id']}")
        check("clean-up: draft deleted", r.status_code in (200, 204), s(r))
    r = admin.get("/api/tenders/import/batches")
    check("import history lists the batches", r.status_code == 200 and len(r.json()) >= 2, s(r))


SUITES: dict[str, Callable[[str], None]] = {
    "identity": identity,
    "tender": tender,
    "workflow": workflow,
    "imports": imports,
    "documents": documents,
    "ai": ai,
    "mcp": mcp,
}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--base", default="http://127.0.0.1:9000")
    p.add_argument("--only", default=",".join(SUITES))
    args = p.parse_args()
    for name in args.only.split(","):
        print(f"\n## {name}")
        try:
            SUITES[name](args.base)
        except Exception as exc:  # report and continue with the next suite
            check(f"{name} suite crashed", False, f"{type(exc).__name__}: {exc}")
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
