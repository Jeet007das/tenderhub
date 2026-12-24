from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    type: str
    title: str
    body: str
    link: str | None
    read_at: datetime | None
    created_at: datetime


class UnreadCount(BaseModel):
    count: int


class Preferences(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    email_enabled: bool = True
    deadline_reminders: bool = True
    saved_search_alerts: bool = True
    bid_updates: bool = True


class AuditOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    at: datetime
    actor_id: uuid.UUID | None
    actor_email: str | None
    action: str
    entity_type: str
    entity_id: str | None
    summary: str
    before: dict[str, Any] | None
    after: dict[str, Any] | None
    ip: str | None
    user_agent: str | None
    via: str | None = None
    agent_run_id: str | None = None


class AuditFacets(BaseModel):
    actions: list[str]
    entity_types: list[str]


class MailLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    to: str
    subject: str
    template: str
    status: str
    error: str | None
    created_at: datetime
    body_html: str | None


class NotifyRequest(BaseModel):
    user_ids: list[uuid.UUID] = Field(min_length=1, max_length=1000)
    type: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=2000)
    link: str | None = Field(default=None, max_length=500)
    email: bool = False


class NotifyResult(BaseModel):
    created: int
    emailed: int
