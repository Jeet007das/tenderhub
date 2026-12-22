"""tender import: source fields on tenders and the import_batches table

Revision ID: 7c1e9a2d4b60
Revises: 4bad2ee9231a
Create Date: 2026-12-22 19:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7c1e9a2d4b60"
down_revision: str | Sequence[str] | None = "4bad2ee9231a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "tenders",
        sa.Column("source", sa.String(length=20), server_default="manual", nullable=False),
        schema="tender",
    )
    op.add_column("tenders", sa.Column("source_portal", sa.String(length=60), nullable=True), schema="tender")
    op.add_column("tenders", sa.Column("source_url", sa.String(length=500), nullable=True), schema="tender")
    op.add_column("tenders", sa.Column("import_batch_id", sa.UUID(), nullable=True), schema="tender")
    op.create_index(op.f("ix_tender_tenders_source"), "tenders", ["source"], unique=False, schema="tender")
    op.create_index(
        op.f("ix_tender_tenders_import_batch_id"), "tenders", ["import_batch_id"], unique=False, schema="tender"
    )
    op.create_table(
        "import_batches",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("source_portal", sa.String(length=60), nullable=True),
        sa.Column("org_id", sa.UUID(), nullable=True),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column("created_by_name", sa.String(length=120), nullable=True),
        sa.Column("total_rows", sa.Integer(), nullable=False),
        sa.Column("created_count", sa.Integer(), nullable=False),
        sa.Column("updated_count", sa.Integer(), nullable=False),
        sa.Column("skipped_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_import_batches")),
        schema="tender",
    )
    op.create_index(
        op.f("ix_tender_import_batches_org_id"), "import_batches", ["org_id"], unique=False, schema="tender"
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_tender_import_batches_org_id"), table_name="import_batches", schema="tender")
    op.drop_table("import_batches", schema="tender")
    op.drop_index(op.f("ix_tender_tenders_import_batch_id"), table_name="tenders", schema="tender")
    op.drop_index(op.f("ix_tender_tenders_source"), table_name="tenders", schema="tender")
    op.drop_column("tenders", "import_batch_id", schema="tender")
    op.drop_column("tenders", "source_url", schema="tender")
    op.drop_column("tenders", "source_portal", schema="tender")
    op.drop_column("tenders", "source", schema="tender")
