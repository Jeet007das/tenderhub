from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    title: str | None
    content_type: str
    size: int
    kind: str
    visibility: str
    owner_user_id: uuid.UUID
    owner_org_id: uuid.UUID | None
    linked_entity_type: str | None
    linked_entity_id: uuid.UUID | None
    sha256: str
    created_at: datetime


class DocumentUrl(BaseModel):
    url: str
    expires_in: int
