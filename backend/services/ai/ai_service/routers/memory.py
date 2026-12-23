"""What the assistant remembers about the signed-in user (/ai/memory): see, add, edit, delete, switch off.

Each user only ever sees and changes their own memories. Turning memory off stops both saving and using them;
the saved ones stay until deleted.
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import delete, func, select
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.features import require_feature
from tenderhub_common.security import Principal, require_permissions

from ..memory import clean_fact, looks_sensitive, memory_on
from ..models import MemoryPreference, UserMemory
from ..schemas import MemoryIn, MemoryItemOut, MemoryOut, MemorySettingsIn

router = APIRouter(prefix="/ai/memory", tags=["memory"], dependencies=[Depends(require_feature("ai_chat"))])
ChatUser = Annotated[Principal, Depends(require_permissions("ai.chat"))]


def _out(m: UserMemory) -> MemoryItemOut:
    return MemoryItemOut(
        id=m.id,
        content=m.content,
        source="manual" if m.source == "manual" else "chat",
        session_id=m.session_id,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


async def _own(session: DbSession, memory_id: uuid.UUID, principal: Principal) -> UserMemory:
    item = await session.get(UserMemory, memory_id)
    if item is None or item.user_id != principal.user_id:
        raise not_found("Memory")
    return item


async def _checked(session: DbSession, principal: Principal, content: str, skip: uuid.UUID | None = None) -> str:
    fact = clean_fact(content)
    if len(fact) < 3:
        raise AppError(422, "invalid_memory", "Write at least a few words.")
    if looks_sensitive(fact):
        raise AppError(
            422,
            "sensitive_memory",
            "Memory can't hold passwords, keys, ID or account numbers, phone numbers or email addresses.",
        )
    same = select(UserMemory.id).where(
        UserMemory.user_id == principal.user_id, func.lower(UserMemory.content) == fact.lower()
    )
    clash = await session.scalar(same.where(UserMemory.id != skip) if skip else same)
    if clash is not None:
        raise AppError(409, "duplicate_memory", "That is already saved.")
    return fact


@router.get("", response_model=MemoryOut)
async def get_memory(request: Request, session: DbSession, principal: ChatUser) -> MemoryOut:
    cfg = request.app.state.settings
    rows = await session.scalars(
        select(UserMemory).where(UserMemory.user_id == principal.user_id).order_by(UserMemory.updated_at.desc())
    )
    return MemoryOut(
        enabled=await memory_on(session, principal.user_id),
        available=cfg.memory_enabled,
        limit=cfg.memory_max_items,
        items=[_out(m) for m in rows],
    )


@router.put("/settings", response_model=MemorySettingsIn)
async def set_memory(body: MemorySettingsIn, session: DbSession, principal: ChatUser) -> MemorySettingsIn:
    pref = await session.get(MemoryPreference, principal.user_id)
    if pref is None:
        session.add(MemoryPreference(user_id=principal.user_id, enabled=body.enabled))
    else:
        pref.enabled = body.enabled
    await session.commit()
    return MemorySettingsIn(enabled=body.enabled)


@router.post("", response_model=MemoryItemOut, status_code=201)
async def add_memory(body: MemoryIn, request: Request, session: DbSession, principal: ChatUser) -> MemoryItemOut:
    fact = await _checked(session, principal, body.content)
    count = await session.scalar(
        select(func.count()).select_from(UserMemory).where(UserMemory.user_id == principal.user_id)
    )
    limit = request.app.state.settings.memory_max_items
    if (count or 0) >= limit:
        raise AppError(409, "memory_full", f"Memory is full ({limit} items). Delete some first.")
    item = UserMemory(user_id=principal.user_id, content=fact, source="manual")
    session.add(item)
    await session.commit()
    await session.refresh(item)
    return _out(item)


@router.patch("/{memory_id}", response_model=MemoryItemOut)
async def edit_memory(memory_id: uuid.UUID, body: MemoryIn, session: DbSession, principal: ChatUser) -> MemoryItemOut:
    item = await _own(session, memory_id, principal)
    item.content = await _checked(session, principal, body.content, skip=item.id)
    item.source = "manual"  # the user has written it now: never trimmed automatically
    await session.commit()
    await session.refresh(item)
    return _out(item)


@router.delete("/{memory_id}", status_code=204)
async def delete_memory(memory_id: uuid.UUID, session: DbSession, principal: ChatUser) -> Response:
    item = await _own(session, memory_id, principal)
    await session.delete(item)
    await session.commit()
    return Response(status_code=204)


@router.delete("", status_code=204)
async def forget_everything(session: DbSession, principal: ChatUser) -> Response:
    await session.execute(delete(UserMemory).where(UserMemory.user_id == principal.user_id))
    await session.commit()
    return Response(status_code=204)
