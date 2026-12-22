"""Knowledge base status (/ai/kb) and AI administration (/ai/admin)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import Integer, cast, func, select
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError
from tenderhub_common.security import Principal, require_permissions

from ..deps import ai_settings
from ..models import AISettings, ChatMessage, ChatSession, KbDocument
from ..runtime import build_index, choose_embedder, spawn
from ..schemas import SettingsIn

router = APIRouter(prefix="/ai", tags=["ai-admin"])
KbManager = Annotated[Principal, Depends(require_permissions("ai.kb_manage"))]
SettingsManager = Annotated[Principal, Depends(require_permissions("ai.settings"))]


@router.get("/kb/documents")
async def kb_documents(session: DbSession, _: KbManager) -> list[dict[str, Any]]:
    rows = await session.scalars(select(KbDocument).order_by(KbDocument.created_at.desc()).limit(500))
    return [
        {
            "document_id": str(r.document_id),
            "filename": r.filename,
            "kind": r.kind,
            "status": r.status,
            "chunks": r.chunks,
            "indexed_at": r.indexed_at,
            "error": r.error,
        }
        for r in rows
    ]


@router.post("/kb/reindex-tenders")
async def reindex_tenders(request: Request, principal: KbManager) -> dict[str, Any]:
    state = request.app.state
    indexer = state.indexer
    if indexer.status["running"]:
        return {"queued": 0, "running": True}
    data = await indexer.tender.get("/internal/tenders", params={"page": 1, "page_size": 1})
    changed = await choose_embedder(state)  # re-probe: Bedrock Titan may work again (or have stopped)
    spawn(
        state,
        build_index(
            indexer, seed=changed and state.settings.seed_knowledge, tenders=True, documents=changed, force=True
        ),
    )
    await record_audit(
        state.bus,
        action="ai.reindex_requested",
        entity_type="ai_index",
        entity_id="tenders",
        summary="Requested a full tender re-index",
        principal=principal,
        request=request,
    )
    embedder = state.vectors.embedder
    return {
        "queued": int(data.get("total", 0)),
        "running": True,
        "embedding_provider": embedder.name,
        "embedding_model": embedder.model,
        "embedding_changed": changed,
    }


@router.get("/kb/stats")
async def kb_stats(request: Request, _: KbManager) -> dict[str, Any]:
    state = request.app.state
    vectors = state.vectors
    embedder = vectors.embedder
    return {
        "tenders_indexed": await vectors.count("tenders"),
        "document_chunks": await vectors.count("documents"),
        "knowledge_chunks": await vectors.count("knowledge"),
        "embedding_provider": embedder.name,
        "embedding_model": embedder.model,
        "embedding_fallback": embedder.name != state.settings.embedding_provider,
        "index_status": state.indexer.status,
        "providers": {name: health.snapshot() for name, health in state.hub.health.items()},
    }


@router.get("/admin/settings")
async def get_settings_route(request: Request, session: DbSession, _: SettingsManager) -> dict[str, Any]:
    return (await ai_settings(request, session)).public(request.app.state.hub.status)


@router.put("/admin/settings")
async def put_settings(
    body: SettingsIn, request: Request, session: DbSession, principal: SettingsManager
) -> dict[str, Any]:
    models = request.app.state.models
    unknown = [k for k in body.enabled_model_keys if k not in models]
    if unknown:
        raise AppError(422, "unknown_model", f"Unknown or unavailable model(s): {', '.join(unknown)}")
    if not body.enabled_model_keys:
        raise AppError(422, "no_model", "Enable at least one model.")
    default = body.default_model_key or body.enabled_model_keys[0]
    if default not in body.enabled_model_keys:
        raise AppError(422, "bad_default", "The default model must be one of the enabled models.")
    row = await session.get(AISettings, 1)
    before = None
    if row is None:
        row = AISettings(id=1)
        session.add(row)
    else:
        before = {
            "default_model_key": row.default_model_key,
            "enabled_model_keys": row.enabled_model_keys,
            "temperature": row.temperature,
            "max_tokens": row.max_tokens,
            "top_k": row.top_k,
            "allow_general_questions": row.allow_general_questions,
        }
    row.default_model_key = default
    row.enabled_model_keys = list(dict.fromkeys(body.enabled_model_keys))
    row.temperature, row.max_tokens, row.top_k = body.temperature, body.max_tokens, body.top_k
    row.allow_general_questions = body.allow_general_questions
    row.system_prompt_extra = body.system_prompt_extra
    row.updated_by_email = principal.email
    await session.commit()
    after = body.model_dump(exclude={"system_prompt_extra"}) | {"default_model_key": default}
    await record_audit(
        request.app.state.bus,
        action="ai.settings_updated",
        entity_type="ai_settings",
        entity_id="1",
        summary="Updated AI settings",
        principal=principal,
        before=before,
        after=after,
        request=request,
    )
    return (await ai_settings(request, session)).public(request.app.state.hub.status)


@router.get("/admin/usage")
async def usage(
    session: DbSession, _: SettingsManager, days: Annotated[int, Query(ge=1, le=365)] = 30
) -> dict[str, Any]:
    since = datetime.now(UTC) - timedelta(days=days)
    answers = (ChatMessage.role == "assistant", ChatMessage.created_at >= since)
    day = func.date_trunc("day", ChatMessage.created_at)
    by_day = await session.execute(
        select(
            day,
            func.count(),
            func.coalesce(func.sum(ChatMessage.input_tokens), 0),
            func.coalesce(func.sum(ChatMessage.output_tokens), 0),
        )
        .where(*answers)
        .group_by(day)
        .order_by(day)
    )
    by_model = await session.execute(
        select(ChatMessage.model_key, func.count()).where(*answers).group_by(ChatMessage.model_key)
    )
    top_users = await session.execute(
        select(ChatSession.user_id, ChatSession.user_email, func.count())
        .select_from(ChatMessage)
        .join(ChatSession, ChatSession.id == ChatMessage.session_id)
        .where(*answers)
        .group_by(ChatSession.user_id, ChatSession.user_email)
        .order_by(func.count().desc())
        .limit(10)
    )
    feedback = (
        await session.execute(
            select(
                func.coalesce(func.sum(cast(ChatMessage.feedback == 1, Integer)), 0),
                func.coalesce(func.sum(cast(ChatMessage.feedback == -1, Integer)), 0),
            ).where(*answers)
        )
    ).one()
    return {
        "by_day": [
            {"date": d.date().isoformat(), "messages": n, "input_tokens": int(i), "output_tokens": int(o)}
            for d, n, i, o in by_day
        ],
        "by_model": [{"model_key": k, "messages": n} for k, n in by_model],
        "top_users": [{"user_id": str(u), "email": e, "messages": n} for u, e, n in top_users],
        "feedback": {"up": int(feedback[0]), "down": int(feedback[1])},
    }
