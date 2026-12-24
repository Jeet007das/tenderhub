"""UI agent ledger (schema uiagent): sessions, runs, steps, blocks

Revision ID: d8e4a1f6c5b3
Revises: c3d9e1a4b7f2
Create Date: 2026-12-23 23:30:00.000000

The UI agent engine (ui_agent/) keeps its records in its own schema so it can be lifted into another service.
LangGraph's checkpoints live in schema uiagent_checkpoints and are created by the checkpointer itself.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d8e4a1f6c5b3"
down_revision: str | None = "c3d9e1a4b7f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "uiagent"
TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.execute(f'CREATE SCHEMA IF NOT EXISTS "{S}"')
    op.create_table(
        "sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("user_email", sa.String(length=320), nullable=False),
        sa.Column("sid", sa.String(length=64), nullable=True),
        sa.Column("tab_id", sa.String(length=64), nullable=False),
        sa.Column("ip_hash", sa.String(length=64), nullable=True),
        sa.Column("user_agent", sa.String(length=300), nullable=True),
        sa.Column("verified_at", TS, nullable=True),
        sa.Column("expires_at", TS, nullable=False),
        sa.Column("last_seen_at", TS, nullable=False),
        sa.Column("ended_at", TS, nullable=True),
        sa.Column("end_reason", sa.String(length=40), nullable=True),
        sa.Column("runs", sa.Integer(), nullable=False),
        sa.Column("cost_usd", sa.Float(), nullable=False),
        sa.Column("created_at", TS, server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sessions")),
        schema=S,
    )
    op.create_index(op.f("ix_uiagent_sessions_user_id"), "sessions", ["user_id"], schema=S)
    op.create_index(op.f("ix_uiagent_sessions_sid"), "sessions", ["sid"], schema=S)
    op.create_table(
        "runs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("chat_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("user_email", sa.String(length=320), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("tab_id", sa.String(length=64), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("route", sa.String(length=12), nullable=True),
        sa.Column("plan", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("cost_usd", sa.Float(), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("models", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("cost_models", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("interrupt", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("actions", sa.Integer(), nullable=False),
        sa.Column("message_id", sa.Uuid(), nullable=True),
        sa.Column("error_code", sa.String(length=60), nullable=True),
        sa.Column("started_at", TS, nullable=False),
        sa.Column("updated_at", TS, nullable=False),
        sa.Column("finished_at", TS, nullable=True),
        sa.ForeignKeyConstraint(
            ["session_id"], [f"{S}.sessions.id"], name=op.f("fk_runs_session_id_sessions"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_runs")),
        schema=S,
    )
    for column in ("chat_id", "user_id", "session_id", "status", "started_at"):
        op.create_index(op.f(f"ix_uiagent_runs_{column}"), "runs", [column], schema=S)
    op.create_table(
        "steps",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("label", sa.String(length=300), nullable=False),
        sa.Column("detail", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("at", TS, nullable=False),
        sa.ForeignKeyConstraint(["run_id"], [f"{S}.runs.id"], name=op.f("fk_steps_run_id_runs"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_steps")),
        schema=S,
    )
    op.create_index(op.f("ix_uiagent_steps_run_id"), "steps", ["run_id"], schema=S)
    op.create_table(
        "blocks",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("blocked", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.String(length=300), nullable=True),
        sa.Column("by_user_id", sa.Uuid(), nullable=True),
        sa.Column("at", TS, nullable=False),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_blocks")),
        schema=S,
    )


def downgrade() -> None:
    op.drop_table("blocks", schema=S)
    op.drop_index(op.f("ix_uiagent_steps_run_id"), table_name="steps", schema=S)
    op.drop_table("steps", schema=S)
    for column in ("chat_id", "user_id", "session_id", "status", "started_at"):
        op.drop_index(op.f(f"ix_uiagent_runs_{column}"), table_name="runs", schema=S)
    op.drop_table("runs", schema=S)
    op.drop_index(op.f("ix_uiagent_sessions_sid"), table_name="sessions", schema=S)
    op.drop_index(op.f("ix_uiagent_sessions_user_id"), table_name="sessions", schema=S)
    op.drop_table("sessions", schema=S)
