"""Chat sessions and streaming answers (/ai/chat/...)."""

from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import AsyncIterator
from typing import Annotated, Any

import anyio
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import delete, select
from sse_starlette import EventSourceResponse
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.features import require_feature
from tenderhub_common.security import Principal, require_permissions

from ..agent import Turn, run_turn
from ..deps import ai_settings, bearer
from ..models import ChatMessage, ChatSession
from ..providers.base import LLMError
from ..schemas import FeedbackIn, MessageOut, SendIn, SessionIn, SessionOut, SessionPatch

log = logging.getLogger("ai.chat")
router = APIRouter(prefix="/ai/chat", tags=["chat"], dependencies=[Depends(require_feature("ai_chat"))])
ChatUser = Annotated[Principal, Depends(require_permissions("ai.chat"))]


def _session_out(s: ChatSession) -> SessionOut:
    return SessionOut(
        id=s.id,
        title=s.title,
        model_key=s.model_key,
        tender_id=s.tender_id,
        created_at=s.created_at,
        updated_at=s.updated_at,
        message_count=s.message_count,
    )


def _message_out(m: ChatMessage) -> MessageOut:
    return MessageOut(
        id=m.id,
        role=m.role,
        content=m.content,
        citations=m.citations or [],
        tool_calls=m.tool_calls or [],
        ui=m.ui or [],
        model_key=m.model_key,
        status=m.status,
        created_at=m.created_at,
        feedback=m.feedback,
    )


async def _own(session: DbSession, session_id: uuid.UUID, principal: Principal) -> ChatSession:
    chat = await session.get(ChatSession, session_id)
    if chat is None or chat.user_id != principal.user_id:
        raise not_found("Chat")
    return chat


@router.get("/sessions", response_model=list[SessionOut])
async def list_sessions(session: DbSession, principal: ChatUser) -> list[SessionOut]:
    rows = await session.scalars(
        select(ChatSession)
        .where(ChatSession.user_id == principal.user_id)
        .order_by(ChatSession.updated_at.desc())
        .limit(200)
    )
    return [_session_out(s) for s in rows]


@router.post("/sessions", response_model=SessionOut, status_code=201)
async def create_session(body: SessionIn, request: Request, session: DbSession, principal: ChatUser) -> SessionOut:
    ai = await ai_settings(request, session)
    if body.model_key and body.model_key not in ai.enabled_model_keys:
        raise AppError(422, "unknown_model", "That model is not enabled.")
    chat = ChatSession(
        user_id=principal.user_id,
        user_email=principal.email,
        org_id=principal.org_id,
        title=(body.title or "New chat").strip()[:200],
        model_key=body.model_key,
        tender_id=body.tender_id,
    )
    session.add(chat)
    await session.commit()
    await session.refresh(chat)
    return _session_out(chat)


@router.patch("/sessions/{session_id}", response_model=SessionOut)
async def rename_session(
    session_id: uuid.UUID, body: SessionPatch, session: DbSession, principal: ChatUser
) -> SessionOut:
    chat = await _own(session, session_id, principal)
    chat.title = body.title.strip()
    await session.commit()
    await session.refresh(chat)
    return _session_out(chat)


@router.delete("/sessions/{session_id}", status_code=204)
async def delete_session(session_id: uuid.UUID, session: DbSession, principal: ChatUser) -> Response:
    chat = await _own(session, session_id, principal)
    await session.execute(delete(ChatMessage).where(ChatMessage.session_id == chat.id))
    await session.delete(chat)
    await session.commit()
    return Response(status_code=204)


@router.get("/sessions/{session_id}/messages", response_model=list[MessageOut])
async def list_messages(session_id: uuid.UUID, session: DbSession, principal: ChatUser) -> list[MessageOut]:
    chat = await _own(session, session_id, principal)
    rows = await session.scalars(
        select(ChatMessage).where(ChatMessage.session_id == chat.id).order_by(ChatMessage.created_at)
    )
    return [_message_out(m) for m in rows]


@router.post("/messages/{message_id}/feedback", response_model=MessageOut)
async def feedback(message_id: uuid.UUID, body: FeedbackIn, session: DbSession, principal: ChatUser) -> MessageOut:
    message = await session.get(ChatMessage, message_id)
    if message is None or message.role != "assistant":
        raise not_found("Message")
    await _own(session, message.session_id, principal)
    message.feedback, message.feedback_comment = body.rating, body.comment
    await session.commit()
    return _message_out(message)


@router.post("/sessions/{session_id}/messages")
async def send_message(
    session_id: uuid.UUID, body: SendIn, request: Request, session: DbSession, principal: ChatUser
) -> EventSourceResponse:
    chat = await _own(session, session_id, principal)
    ai = await ai_settings(request, session)
    model = ai.model(body.model_key or chat.model_key)
    if model is None:
        raise AppError(503, "no_model", "No AI model is enabled. Ask an administrator to enable one.")
    memory = request.app.state.memory
    # Short-term memory: the chat's summary plus its recent messages. Long-term: what we know about this user.
    history = await memory.history(session, chat)
    facts = await memory.facts(session, principal.user_id)
    summary = chat.summary
    session.add(ChatMessage(session_id=chat.id, role="user", content=body.content, model_key=model.key))
    if chat.message_count == 0 and chat.title in ("", "New chat"):
        chat.title = next(iter(body.content.strip().splitlines()), "")[:80] or "New chat"
    chat.message_count += 1
    chat.model_key = model.key
    await session.commit()

    turn = Turn(
        principal,
        bearer(request),
        body.content,
        history,
        model,
        ai,
        str(chat.tender_id) if chat.tender_id else None,
        summary=summary,
        memories=facts,
    )
    background_model = ai.model(None) or model  # the default model writes summaries and memories
    graph = request.app.state.graph
    sessionmaker = request.app.state.db.sessionmaker
    assistant_id = uuid.uuid4()

    async def events() -> AsyncIterator[dict[str, Any]]:
        started = time.perf_counter()
        streamed: list[str] = []
        final: dict[str, Any] = {}
        tools: list[dict[str, Any]] = []
        shown: list[dict[str, Any]] = []
        error: dict[str, str] | None = None
        completed = False  # stays False when the stream is cut off (client gone, server shutting down)
        try:
            yield {"event": "start", "data": json.dumps({"message_id": str(assistant_id)})}
            async for name, data in run_turn(graph, turn):
                if name == "_final":
                    final = data
                    completed = True
                    continue
                if name == "token":
                    streamed.append(data["text"])
                elif name == "tool" and data.get("status") != "started":
                    tools.append(data)
                elif name == "ui":
                    shown.append(data["item"])
                yield {"event": name, "data": json.dumps(data)}
        except LLMError as exc:
            error = {"code": "llm_unavailable", "message": str(exc)}
        except Exception:
            log.exception("chat turn failed")
            error = {"code": "internal_error", "message": "The assistant hit an error. Please try again."}
        finally:
            latency = int((time.perf_counter() - started) * 1000)
            usage = final.get("usage") or {}
            answered = final.get("answered") or {"model_key": model.key, "provider": model.provider, "fallback": False}
            with anyio.CancelScope(shield=True):
                async with sessionmaker() as db:
                    db.add(
                        ChatMessage(
                            id=assistant_id,
                            session_id=chat.id,
                            role="assistant",
                            content=final.get("answer") or "".join(streamed).strip(),
                            citations=final.get("citations") or [],
                            tool_calls=final.get("tool_log") or tools,
                            ui=final.get("ui") or shown,
                            model_key=answered["model_key"],
                            status="error" if error else ("ok" if completed else "interrupted"),
                            input_tokens=int(usage.get("input_tokens", 0)),
                            output_tokens=int(usage.get("output_tokens", 0)),
                            latency_ms=latency,
                        )
                    )
                    stored = await db.get(ChatSession, chat.id)
                    if stored is not None:
                        stored.message_count += 1
                    await db.commit()
            if completed and not error:
                memory.after_turn(
                    chat_id=chat.id,
                    user_id=principal.user_id,
                    question=body.content,
                    answer=final.get("answer") or "",
                    model=background_model,
                )
        if error:
            yield {"event": "error", "data": json.dumps(error)}
        else:
            yield {
                "event": "done",
                "data": json.dumps({"message_id": str(assistant_id), "usage": usage, "latency_ms": latency} | answered),
            }

    return EventSourceResponse(events(), ping=15, headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
