"""administrators get the UI agent (ai.ui_agent)

The catalog now gives the system Administrator role ai.ui_agent. seed_catalog only sets a non-super-admin role's
permissions when the role is first created, so existing databases get the grant here, once. An administrator who
later removes it in Roles & permissions keeps it removed.

Revision ID: 7c4e2a9b1d63
Revises: 5442f299fa0f
Create Date: 2026-12-23 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7c4e2a9b1d63"
down_revision: str | None = "5442f299fa0f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD = "The assistant moves pages and fills forms from the chat. Costly: only roles with ai.ui_agent (super admin)."
NEW = "The assistant moves pages and fills forms from the chat. Costly: only roles with ai.ui_agent (administrators)."


def upgrade() -> None:
    # A fresh database has no roles or permissions yet (seed_catalog creates them after migrating): nothing to do.
    op.execute(
        sa.text(
            "INSERT INTO identity.role_permissions (role_id, permission_code) "
            "SELECT r.id, p.code FROM identity.roles r JOIN identity.permissions p ON p.code = 'ai.ui_agent' "
            "WHERE r.key = 'admin' AND r.is_system "
            "ON CONFLICT DO NOTHING"
        )
    )
    op.execute(
        sa.text(
            "UPDATE identity.features SET description = :new WHERE key = 'ui_agent' AND description = :old"
        ).bindparams(new=NEW, old=OLD)
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            "DELETE FROM identity.role_permissions rp USING identity.roles r "
            "WHERE rp.role_id = r.id AND r.key = 'admin' AND r.is_system AND rp.permission_code = 'ai.ui_agent'"
        )
    )
    op.execute(
        sa.text(
            "UPDATE identity.features SET description = :old WHERE key = 'ui_agent' AND description = :new"
        ).bindparams(new=NEW, old=OLD)
    )
