"""chat summary and user memory

Revision ID: c3d9e1a4b7f2
Revises: 96a501b27f02
Create Date: 2026-12-23 21:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c3d9e1a4b7f2"
down_revision: str | None = "96a501b27f02"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chat_sessions", sa.Column("summary", sa.Text(), nullable=True), schema="ai")
    op.add_column(
        "chat_sessions", sa.Column("summarized_count", sa.Integer(), server_default="0", nullable=False), schema="ai"
    )
    op.create_table(
        "user_memories",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("content", sa.String(length=300), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_memories")),
        schema="ai",
    )
    op.create_index(op.f("ix_ai_user_memories_user_id"), "user_memories", ["user_id"], unique=False, schema="ai")
    op.create_table(
        "memory_prefs",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_memory_prefs")),
        schema="ai",
    )


def downgrade() -> None:
    op.drop_table("memory_prefs", schema="ai")
    op.drop_index(op.f("ix_ai_user_memories_user_id"), table_name="user_memories", schema="ai")
    op.drop_table("user_memories", schema="ai")
    op.drop_column("chat_sessions", "summarized_count", schema="ai")
    op.drop_column("chat_sessions", "summary", schema="ai")
