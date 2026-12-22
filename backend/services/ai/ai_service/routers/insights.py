"""AI insights on a tender, smart search and the model list."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError
from tenderhub_common.features import require_feature
from tenderhub_common.security import Principal, require_permissions

from ..deps import ai_settings, bearer
from ..providers.base import LLMError

router = APIRouter(prefix="/ai", tags=["insights"])
InsightUser = Annotated[Principal, Depends(require_permissions("ai.insights"))]
_insights = [Depends(require_feature("ai_insights"))]


@router.get("/models")
async def list_models(
    request: Request, session: DbSession, _: Annotated[Principal, Depends(require_permissions("ai.chat"))]
) -> list[dict[str, Any]]:
    ai = await ai_settings(request, session)
    hub = request.app.state.hub
    return [ai.models[k].public(ai.default_model_key, hub.status(ai.models[k])) for k in ai.enabled_model_keys]


@router.post("/insights/tenders/{tender_id}/summary", dependencies=_insights)
async def tender_summary(
    tender_id: uuid.UUID, request: Request, session: DbSession, principal: InsightUser, refresh: bool = False
) -> dict[str, Any]:
    ai = await ai_settings(request, session)
    model = ai.model(None)
    if model is None:
        raise AppError(503, "no_model", "No AI model is enabled.")
    result: dict[str, Any] = await request.app.state.insights.summary(
        session, principal, bearer(request), tender_id, model, refresh
    )
    return result


@router.post("/insights/tenders/{tender_id}/fit", dependencies=_insights)
async def tender_fit(
    tender_id: uuid.UUID, request: Request, session: DbSession, principal: InsightUser, refresh: bool = False
) -> dict[str, Any]:
    ai = await ai_settings(request, session)
    model = ai.model(None)
    if model is None:
        raise AppError(503, "no_model", "No AI model is enabled.")
    result: dict[str, Any] = await request.app.state.insights.fit(
        session, principal, bearer(request), tender_id, model, refresh
    )
    return result


def _days_left(deadline: Any) -> int | None:
    try:
        end = datetime.fromisoformat(str(deadline).replace("Z", "+00:00"))
    except ValueError:
        return None
    return max((end - datetime.now(UTC)).days, 0)


@router.get("/search", dependencies=[Depends(require_feature("smart_search"))])
async def smart_search(
    request: Request,
    _: Annotated[Principal, Depends(require_permissions("tender.view"))],
    q: Annotated[str, Query(min_length=2, max_length=300)],
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> dict[str, Any]:
    try:
        hits = await request.app.state.vectors.query("tenders", q, limit, {"status": "published"})
    except LLMError as exc:
        raise AppError(503, "embeddings_unavailable", str(exc)) from exc
    items = []
    for hit in hits:
        m = hit.metadata
        items.append(
            {
                "id": m.get("tender_id", hit.id),
                "reference_no": m.get("reference_no"),
                "title": m.get("title"),
                "summary": m.get("summary"),
                "buyer_org_id": m.get("buyer_org_id"),
                "buyer_org_name": m.get("buyer_org_name"),
                "state_code": m.get("state_code"),
                "state_name": m.get("state_name"),
                "district": m.get("district"),
                "domain_key": m.get("domain_key"),
                "domain_name": m.get("domain_name"),
                "category": m.get("category"),
                "procurement_category": m.get("procurement_category"),
                "tender_type": m.get("tender_type"),
                "estimated_value": m.get("estimated_value"),
                "emd_amount": m.get("emd_amount"),
                "emd_exempt_allowed": bool(m.get("emd_exempt_allowed", False)),
                "published_at": m.get("published_at"),
                "bid_submission_end": m.get("bid_submission_end"),
                "status": m.get("status"),
                "days_left": _days_left(m.get("bid_submission_end")),
                "is_watched": False,
                "tags": [],
                "bid_count": m.get("bid_count", 0),
                "is_demo": bool(m.get("is_demo", False)),
                "score": round(hit.score, 4),
            }
        )
    return {"items": items}
