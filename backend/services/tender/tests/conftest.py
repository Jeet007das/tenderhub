from tenderhub_common.testing import configure_test_env

configure_test_env(SEED_DEMO="false", CLOSE_LOOP_SECONDS="0")

import os  # noqa: E402
import uuid  # noqa: E402
from collections.abc import AsyncIterator  # noqa: E402
from datetime import UTC, datetime, timedelta  # noqa: E402
from typing import Any  # noqa: E402

import fakeredis  # noqa: E402
import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from tender_service.main import app  # noqa: E402
from tender_service.models import Base  # noqa: E402
from tenderhub_common.catalog import SYSTEM_ROLES  # noqa: E402
from tenderhub_common.db import Database  # noqa: E402
from tenderhub_common.errors import AppError  # noqa: E402
from tenderhub_common.security import Principal  # noqa: E402
from tenderhub_common.testing import auth_headers, make_principal  # noqa: E402

ROLES = {r.key: r for r in SYSTEM_ROLES}


class OfflineIdentity:
    """Identity is never reachable in tests: recommendations fall back to demo profiles."""

    async def get(self, path: str, **_: Any) -> Any:
        raise AppError(502, "upstream_unavailable", "offline")

    async def aclose(self) -> None:
        return None


@pytest.fixture(scope="session")
async def client() -> AsyncIterator[AsyncClient]:
    db = Database(os.environ["DATABASE_URL"])
    await db.reset_schema("tender", Base.metadata)
    app.state.db = db
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app.state.identity = OfflineIdentity()
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c,
    ):
        yield c
    await db.dispose()


def person(role: str, *, org_id: uuid.UUID | None = None, org_type: str | None = None, name: str = "") -> Principal:
    default_type = {"bidder": "vendor", "procurement_officer": "buyer", "evaluator": "buyer"}.get(role, "platform")
    return make_principal(
        roles=(role,),
        permissions=tuple(ROLES[role].permissions),
        org_id=org_id or uuid.uuid4(),
        org_type=org_type or default_type,
        org_name=name or f"{role.title()} Org {uuid.uuid4().hex[:4]}",
        name=name or role.title(),
    )


def h(principal: Principal) -> dict[str, str]:
    return auth_headers(principal)


def iso(at: datetime) -> str:
    return at.isoformat()


def full_tender(**overrides: Any) -> dict[str, Any]:
    end = datetime.now(UTC) + timedelta(days=30)
    data: dict[str, Any] = {
        "title": "Construction of test bridge",
        "description": "Construction of a high-level bridge with approaches, as per drawings and specifications.",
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
        "bid_submission_end": iso(end),
        "bid_opening_at": iso(end + timedelta(hours=2)),
        "contact_email": "officer@demo.example",
        "mse_preference": True,
        "emd_exempt_allowed": True,
        "eligibility": [
            {"id": "fin-1", "type": "financial", "description": "Turnover of at least 1 Cr", "mandatory": True}
        ],
        "boq": [
            {"line_no": 1, "description": "RCC M25", "unit": "Cum", "quantity": 100, "estimated_rate": 50_000},
            {"line_no": 2, "description": "Steel Fe500D", "unit": "MT", "quantity": 10, "estimated_rate": 500_000},
        ],
    }
    data.update(overrides)
    return data


async def publish_tender(client: AsyncClient, officer: Principal, **overrides: Any) -> dict[str, Any]:
    r = await client.post("/tenders", json=full_tender(**overrides), headers=h(officer))
    assert r.status_code == 201, r.text
    r = await client.post(f"/tenders/{r.json()['id']}/publish", headers=h(officer))
    assert r.status_code == 200, r.text
    return r.json()["tender"]  # type: ignore[no-any-return]


async def events(kind: str) -> list[dict[str, Any]]:
    import json

    entries = await app.state.redis.xrange("tenderhub:events")
    return [json.loads(f["payload"]) for _, f in entries if f["type"] == kind]


def code(response: Any) -> str:
    return str(response.json()["error"]["code"])


async def expire(tender_id: str) -> None:
    """Simulate time passing: move the bid deadline into the past."""
    from sqlalchemy import text

    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE tender.tenders SET bid_submission_end = now() - interval '1 hour', "
                "bid_opening_at = now() - interval '30 minutes', clarification_end = NULL WHERE id = :id"
            ),
            {"id": tender_id},
        )


def complete_bid(factor: float, *, msme: bool = False) -> dict[str, Any]:
    """A submittable bid for full_tender(), priced at `factor` x the BOQ estimate."""
    return {
        "technical": {"compliance": [{"criterion_id": "fin-1", "complies": True}], "experience_years": 12},
        "financial": {"items": [{"line_no": 1, "rate": 50_000 * factor}, {"line_no": 2, "rate": 500_000 * factor}]},
        "emd": {"mode": "online", "reference": "UTR123456", "amount": 236_000},
        "declarations": {
            "accept_terms": True,
            "no_blacklisting": True,
            "udyam_number": "UDYAM-MH-01-0000001" if msme else None,
        },
    }


async def submitted_bid(
    client: AsyncClient, vendor: Principal, tender_id: str, factor: float, *, msme: bool = False
) -> str:
    r = await client.post(f"/tenders/{tender_id}/bids", headers=h(vendor))
    assert r.status_code == 200, r.text
    bid_id = str(r.json()["id"])
    r = await client.patch(f"/bids/{bid_id}", json=complete_bid(factor, msme=msme), headers=h(vendor))
    assert r.status_code == 200, r.text
    r = await client.post(f"/bids/{bid_id}/submit", headers=h(vendor))
    assert r.status_code == 200, r.text
    return bid_id
