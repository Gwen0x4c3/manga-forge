"""Add project-owned novel source, understanding and adaptation tables.

Revision ID: 20261129_novel_workspace
Revises: 35cf1734d329
"""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op
from app.database import Base

revision = "20261129_novel_workspace"
down_revision = "35cf1734d329"
branch_labels = None
depends_on = None


def upgrade() -> None:
    offline = op.get_context().as_sql
    existing_tables: set[str] = set()
    if not offline:
        # The legacy schema was bootstrapped by init_db and has no Alembic revision.
        # Fill in missing legacy tables so this base revision also works on an empty database.
        bind = op.get_bind()
        legacy_tables = [table for table in Base.metadata.sorted_tables if not table.name.startswith("novel_")]
        Base.metadata.create_all(bind, tables=legacy_tables, checkfirst=True)
        existing_tables = set(sa.inspect(bind).get_table_names())

    def create_table(name, *columns_and_constraints):
        if name not in existing_tables:
            op.create_table(name, *columns_and_constraints)

    create_table(
        "novel_series",
        sa.Column("id", sa.CHAR(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("visual_profile", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    create_table(
        "novel_volumes",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("series_id", sa.CHAR(36), sa.ForeignKey("novel_series.id", ondelete="CASCADE"), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("source_hash", sa.CHAR(64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("series_id", "number", name="uq_novel_volume_number"),
        sa.UniqueConstraint("series_id", "source_hash", name="uq_novel_volume_source"),
    )
    create_table(
        "novel_chapters",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("volume_id", sa.CHAR(36), sa.ForeignKey("novel_volumes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("analysis_status", sa.String(20), server_default="pending", nullable=False),
        sa.Column("analysis", sa.JSON(), nullable=True),
        sa.Column("analysis_error", sa.Text(), nullable=True),
        sa.Column("analysis_token", sa.CHAR(36), nullable=True),
        sa.Column("analysis_lease_until", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("volume_id", "number", name="uq_novel_chapter_number"),
    )
    create_table(
        "novel_paragraphs",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("chapter_id", sa.CHAR(36), sa.ForeignKey("novel_chapters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text().with_variant(mysql.LONGTEXT(), "mysql"), nullable=False),
        sa.UniqueConstraint("chapter_id", "number", name="uq_novel_paragraph_number"),
    )
    create_table(
        "novel_findings",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("series_id", sa.CHAR(36), sa.ForeignKey("novel_series.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("name_key", sa.CHAR(64), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("lock_design", sa.Boolean(), server_default="0", nullable=False),
        sa.Column("asset_id", sa.CHAR(36), sa.ForeignKey("assets.id", ondelete="SET NULL"), nullable=True),
        sa.UniqueConstraint("series_id", "kind", "name_key", name="uq_novel_finding_name"),
    )
    create_table(
        "novel_adaptations",
        sa.Column("id", sa.CHAR(36), primary_key=True),
        sa.Column("project_id", sa.CHAR(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    # create_all also builds this index when the API has already initialized the workspace.
    project_index = "ix_novel_adaptations_project_id"
    if "novel_adaptations" not in existing_tables or project_index not in {
        index["name"] for index in sa.inspect(bind).get_indexes("novel_adaptations")
    }:
        op.create_index(project_index, "novel_adaptations", ["project_id"])


def downgrade() -> None:
    for name in (
        "novel_adaptations",
        "novel_findings",
        "novel_paragraphs",
        "novel_chapters",
        "novel_volumes",
        "novel_series",
    ):
        op.drop_table(name)
