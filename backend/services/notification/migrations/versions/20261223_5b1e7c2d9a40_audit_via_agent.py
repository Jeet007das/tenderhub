"""audit: via ui_agent and agent run id

Revision ID: 5b1e7c2d9a40
Revises: cc4585b32ca1
Create Date: 2026-12-23 23:10:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "5b1e7c2d9a40"
down_revision: str | None = "cc4585b32ca1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("audit_logs", sa.Column("via", sa.String(length=20), nullable=True), schema="notify")
    op.add_column("audit_logs", sa.Column("agent_run_id", sa.String(length=64), nullable=True), schema="notify")


def downgrade() -> None:
    op.drop_column("audit_logs", "agent_run_id", schema="notify")
    op.drop_column("audit_logs", "via", schema="notify")
