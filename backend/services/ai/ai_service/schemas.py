from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class SessionIn(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    model_key: str | None = Field(default=None, max_length=40)
    tender_id: uuid.UUID | None = None


class SessionPatch(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class SessionOut(BaseModel):
    id: uuid.UUID
    title: str
    model_key: str | None
    tender_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    message_count: int


class MessageOut(BaseModel):
    id: uuid.UUID
    role: str
    content: str
    citations: list[dict[str, Any]]
    tool_calls: list[dict[str, Any]]
    ui: list[dict[str, Any]] = []
    model_key: str | None
    status: str
    created_at: datetime
    feedback: int | None


class SendIn(BaseModel):
    content: str = Field(min_length=1, max_length=8000)
    model_key: str | None = Field(default=None, max_length=40)


class TranscriptOut(BaseModel):
    text: str


class MemoryIn(BaseModel):
    content: str = Field(min_length=1, max_length=300)


class MemorySettingsIn(BaseModel):
    enabled: bool


class MemoryItemOut(BaseModel):
    id: uuid.UUID
    content: str
    source: Literal["chat", "manual"]
    session_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class MemoryOut(BaseModel):
    enabled: bool  # the user's switch
    available: bool  # memory is on for this TenderHub (MEMORY_ENABLED)
    limit: int
    items: list[MemoryItemOut]


class FeedbackIn(BaseModel):
    rating: Literal[1, -1]
    comment: str | None = Field(default=None, max_length=1000)


class SettingsIn(BaseModel):
    default_model_key: str | None = None
    enabled_model_keys: list[str] = Field(default_factory=list, max_length=20)
    temperature: float = Field(default=0.2, ge=0, le=1)
    max_tokens: int = Field(default=1200, ge=100, le=4000)
    top_k: int = Field(default=4, ge=1, le=10)
    allow_general_questions: bool = True
    system_prompt_extra: str = Field(default="", max_length=2000)
