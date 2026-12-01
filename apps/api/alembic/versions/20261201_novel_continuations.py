"""Link a manga branch to its source novel and track generated episodes."""

import sqlalchemy as sa
from alembic import op

revision = "20261201_novel_continuations"
down_revision = "20261129_adopt_novel_findings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = set() if op.get_context().as_sql else set(sa.inspect(op.get_bind()).get_table_names())
    if "novel_continuation_bindings" not in tables:
        op.create_table(
            "novel_continuation_bindings",
            sa.Column("branch_id", sa.CHAR(36), sa.ForeignKey("branches.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("series_id", sa.CHAR(36), sa.ForeignKey("novel_series.id", ondelete="CASCADE"), nullable=False),
        )
    if "novel_continuation_episodes" not in tables:
        op.create_table(
            "novel_continuation_episodes",
            sa.Column("episode_id", sa.CHAR(36), sa.ForeignKey("episodes.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("plan_id", sa.CHAR(36),
                      sa.ForeignKey("novel_adaptations.id", ondelete="CASCADE"), nullable=False),
            sa.Column("series_id", sa.CHAR(36), sa.ForeignKey("novel_series.id", ondelete="SET NULL")),
        )
        op.create_index("ix_novel_continuation_episodes_plan_id", "novel_continuation_episodes", ["plan_id"])


def downgrade() -> None:
    op.drop_table("novel_continuation_episodes")
    op.drop_table("novel_continuation_bindings")
