"""Adopt early novel findings tables that predate the design flag."""

import sqlalchemy as sa

from alembic import op

revision = "20261129_adopt_novel_findings"
down_revision = "20261129_novel_style_refs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The initial offline CREATE already includes the flag. Inspect live schemas
    # because the old create-all bootstrap left existing tables as they were.
    if op.get_context().as_sql:
        return
    if "lock_design" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("novel_findings")}:
        op.add_column("novel_findings", sa.Column("lock_design", sa.Boolean(), server_default="0", nullable=False))


def downgrade() -> None:
    # The preceding tracked revision includes lock_design as well.
    pass
