from datetime import datetime
from uuid import uuid4

from sqlalchemy import CHAR, JSON, DateTime, ForeignKey, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class NovelAdaptation(Base):
    __tablename__ = "novel_adaptations"

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class NovelContinuationBinding(Base):
    """The preferred novel edition for an imported manga branch."""

    __tablename__ = "novel_continuation_bindings"

    branch_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("branches.id", ondelete="CASCADE"), primary_key=True)
    series_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_series.id", ondelete="CASCADE"))


class NovelContinuationEpisode(Base):
    """Output provenance. The plan owns the immutable source and visual snapshot."""

    __tablename__ = "novel_continuation_episodes"

    episode_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("episodes.id", ondelete="CASCADE"), primary_key=True)
    plan_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_adaptations.id", ondelete="CASCADE"), index=True)
    series_id: Mapped[str | None] = mapped_column(CHAR(36), ForeignKey("novel_series.id", ondelete="SET NULL"))
