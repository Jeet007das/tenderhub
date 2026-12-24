"""AI service storage (schema `ai`): chat history and memory, AI settings, insight cache, knowledge-base records."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from tenderhub_common.db import schema_metadata

SCHEMA = "ai"


class Base(DeclarativeBase):
    metadata = schema_metadata(SCHEMA)


def _now() -> Any:
    return mapped_column(DateTime(timezone=True), server_default=func.now())


class ChatSession(Base):
    __tablename__ = "chat_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    user_email: Mapped[str] = mapped_column(String(320))
    org_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    title: Mapped[str] = mapped_column(String(200), default="New chat")
    model_key: Mapped[str | None] = mapped_column(String(40))
    tender_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    message_count: Mapped[int] = mapped_column(Integer, default=0)
    # Rolling summary: the oldest `summarized_count` ok messages (by time) are condensed into `summary`.
    summary: Mapped[str | None] = mapped_column(Text)
    summarized_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ai.chat_sessions.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(12))
    content: Mapped[str] = mapped_column(Text, default="")
    citations: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    tool_calls: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    # Charts, tables and stat tiles shown with the answer (tenderhub_common.ui_resources), drawn by the chat.
    ui: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default=text("'[]'::jsonb"))
    model_key: Mapped[str | None] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(12), default="ok")
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    feedback: Mapped[int | None] = mapped_column(Integer)
    feedback_comment: Mapped[str | None] = mapped_column(String(1000))
    created_at: Mapped[datetime] = _now()


class AISettings(Base):
    __tablename__ = "settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    default_model_key: Mapped[str | None] = mapped_column(String(40))
    enabled_model_keys: Mapped[list[str]] = mapped_column(JSONB, default=list)
    temperature: Mapped[float] = mapped_column(Float, default=0.2)
    max_tokens: Mapped[int] = mapped_column(Integer, default=1200)
    top_k: Mapped[int] = mapped_column(Integer, default=4)
    allow_general_questions: Mapped[bool] = mapped_column(Boolean, default=True)
    system_prompt_extra: Mapped[str] = mapped_column(Text, default="")
    updated_by_email: Mapped[str | None] = mapped_column(String(320))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class InsightCache(Base):
    __tablename__ = "insight_cache"
    __table_args__ = (UniqueConstraint("tender_id", "kind", "org_key", "tender_version", "model_key"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tender_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    kind: Mapped[str] = mapped_column(String(20))
    org_key: Mapped[str] = mapped_column(String(40), default="")
    tender_version: Mapped[int] = mapped_column(Integer, default=0)
    model_key: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = _now()


class KbDocument(Base):
    __tablename__ = "kb_documents"

    document_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    filename: Mapped[str] = mapped_column(String(300))
    kind: Mapped[str] = mapped_column(String(30))
    visibility: Mapped[str] = mapped_column(String(20), default="public")
    owner_org_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    linked_entity_type: Mapped[str | None] = mapped_column(String(30))
    linked_entity_id: Mapped[str | None] = mapped_column(String(64))
    content_type: Mapped[str | None] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    status: Mapped[str] = mapped_column(String(12), default="queued")
    chunks: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String(300))
    indexed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now()


class UserMemory(Base):
    """A lasting fact or preference about a user, used in all their chats. Saved from chat or added by the user."""

    __tablename__ = "user_memories"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    content: Mapped[str] = mapped_column(String(300))
    source: Mapped[str] = mapped_column(String(10), default="chat")  # chat | manual
    session_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # the chat it came from (may since be deleted)
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class MemoryPreference(Base):
    """A user's memory switch. No row means memory is on."""

    __tablename__ = "memory_prefs"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
