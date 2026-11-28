"""Store uploaded novel style references.

Revision ID: 20261129_novel_style_refs
Revises: 20261129_novel_illustrations
"""

import sqlalchemy as sa

from alembic import op

revision = "20261129_novel_style_refs"
down_revision = "20261129_novel_illustrations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not op.get_context().as_sql and sa.inspect(op.get_bind()).has_table("novel_style_references"):
        return
    op.create_table(
        "novel_style_references",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("series_id", sa.CHAR(36), sa.ForeignKey("novel_series.id", ondelete="CASCADE"), nullable=False),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("object_key", sa.String(500), nullable=False),
        sa.Column("digest", sa.CHAR(64), nullable=False),
        sa.Column("mime_type", sa.String(50), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("series_id", "digest", name="uq_novel_style_reference_digest"),
    )


def downgrade() -> None:
    op.drop_table("novel_style_references")
