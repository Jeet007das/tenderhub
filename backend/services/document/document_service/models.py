"""Document metadata. File bytes live in the storage backend (local disk or S3)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, Index, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from tenderhub_common.db import schema_metadata

from .config import SCHEMA


class Base(DeclarativeBase):
    metadata = schema_metadata(SCHEMA)


class Document(Base):
    __tablename__ = "documents"
    __table_args__ = (
        Index("ix_documents_link", "linked_entity_type", "linked_entity_id"),
        Index("ix_documents_owner_org", "owner_org_id"),
        Index("ix_documents_kind", "kind"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(32))
    title: Mapped[str | None] = mapped_column(String(200))
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    storage_backend: Mapped[str] = mapped_column(String(8))
    storage_key: Mapped[str] = mapped_column(String(512))
    visibility: Mapped[str] = mapped_column(String(16))
    owner_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    owner_org_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    linked_entity_type: Mapped[str | None] = mapped_column(String(32))
    linked_entity_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # For bid documents: the buyer org of the tender, resolved at upload time.
    shared_org_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
