"""Service-to-service routes. The gateway never forwards /internal/*."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from tenderhub_common.security import require_internal

from ..schemas import NotifyRequest, NotifyResult

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(require_internal)])


@router.post("/notify", response_model=NotifyResult)
async def notify(body: NotifyRequest, request: Request) -> NotifyResult:
    processor = request.app.state.processor
    emailed = await processor.alert(
        list(body.user_ids),
        type=body.type,
        title=body.title,
        body=body.body,
        link=body.link,
        preference=None,
        send_email=body.email,
    )
    return NotifyResult(created=len(set(body.user_ids)), emailed=emailed)
