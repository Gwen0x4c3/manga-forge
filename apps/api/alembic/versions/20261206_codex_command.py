"""Store the local CLI launch command selected for a provider."""

import sqlalchemy as sa
from alembic import op

revision = "20261206_codex_command"
down_revision = "20261201_novel_continuations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not op.get_context().as_sql:
        columns = sa.inspect(op.get_bind()).get_columns("model_providers")
        if any(column["name"] == "cli_command" for column in columns):
            return  # Fresh installs bootstrap the current model schema.
    op.add_column("model_providers", sa.Column("cli_command", sa.String(500), nullable=True))


def downgrade() -> None:
    op.drop_column("model_providers", "cli_command")
