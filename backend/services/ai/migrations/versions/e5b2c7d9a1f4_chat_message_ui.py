"""chat message ui: charts, tables and stat tiles shown with an answer

Revision ID: e5b2c7d9a1f4
Revises: d8e4a1f6c5b3
Create Date: 2026-12-24 11:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e5b2c7d9a1f4"
down_revision: str | None = "d8e4a1f6c5b3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "chat_messages",
        sa.Column("ui", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False),
        schema="ai",
    )


def downgrade() -> None:
    op.drop_column("chat_messages", "ui", schema="ai")
