"""Store chapter illustrations and reviewed character references.

Revision ID: 20261129_novel_illustrations
Revises: 20261129_novel_workspace
"""

import sqlalchemy as sa

from alembic import op

revision = "20261129_novel_illustrations"
down_revision = "20261129_novel_workspace"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not op.get_context().as_sql and sa.inspect(op.get_bind()).has_table("novel_illustrations"):
        return
    op.create_table(
        "novel_illustrations",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("chapter_id", sa.CHAR(36), sa.ForeignKey("novel_chapters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("paragraph_number", sa.Integer(), nullable=True),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("original_path", sa.String(1000), nullable=True),
        sa.Column("alt", sa.Text(), nullable=True),
        sa.Column("caption", sa.Text(), nullable=True),
        sa.Column("object_key", sa.String(500), nullable=False),
        sa.Column("digest", sa.CHAR(64), nullable=False),
        sa.Column("mime_type", sa.String(50), nullable=False),
        sa.Column("role", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("suggestions", sa.JSON(), nullable=False),
        sa.Column("assignment", sa.String(20), nullable=True),
        sa.Column("asset_id", sa.CHAR(36), sa.ForeignKey("assets.id", ondelete="SET NULL"), nullable=True),
        sa.Column("asset_image_id", sa.CHAR(36), sa.ForeignKey("asset_images.id", ondelete="SET NULL"), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("recognition_token", sa.CHAR(36), nullable=True),
        sa.Column("recognition_lease_until", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("chapter_id", "position", name="uq_novel_illustration_position"),
    )


def downgrade() -> None:
    op.drop_table("novel_illustrations")
