"""Immutable novel source and its source-backed series memory."""

import uuid
from datetime import datetime

from sqlalchemy import CHAR, JSON, DateTime, ForeignKey, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.mysql import LONGTEXT
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def novel_id() -> str:
    return str(uuid.uuid4())


class NovelSeries(Base):
    __tablename__ = "novel_series"

    id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    visual_profile: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(), server_default=func.now(), onupdate=func.now())


class NovelVolume(Base):
    __tablename__ = "novel_volumes"
    __table_args__ = (
        UniqueConstraint("series_id", "number", name="uq_novel_volume_number"),
        UniqueConstraint("series_id", "source_hash", name="uq_novel_volume_source"),
    )

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=novel_id)
    series_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_series.id", ondelete="CASCADE"))
    number: Mapped[int]
    title: Mapped[str] = mapped_column(String(255))
    source_hash: Mapped[str] = mapped_column(CHAR(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(), server_default=func.now())


class NovelChapter(Base):
    __tablename__ = "novel_chapters"
    __table_args__ = (UniqueConstraint("volume_id", "number", name="uq_novel_chapter_number"),)

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=novel_id)
    volume_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_volumes.id", ondelete="CASCADE"))
    number: Mapped[int]
    title: Mapped[str] = mapped_column(String(255))
    analysis_status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending")
    analysis: Mapped[dict | None] = mapped_column(JSON)
    analysis_error: Mapped[str | None] = mapped_column(Text)
    analysis_token: Mapped[str | None] = mapped_column(CHAR(36))
    analysis_lease_until: Mapped[datetime | None] = mapped_column(DateTime())


class NovelParagraph(Base):
    __tablename__ = "novel_paragraphs"
    __table_args__ = (UniqueConstraint("chapter_id", "number", name="uq_novel_paragraph_number"),)

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=novel_id)
    chapter_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_chapters.id", ondelete="CASCADE"))
    number: Mapped[int]
    text: Mapped[str] = mapped_column(Text().with_variant(LONGTEXT(), "mysql"))


class NovelFinding(Base):
    __tablename__ = "novel_findings"
    __table_args__ = (UniqueConstraint("series_id", "kind", "name_key", name="uq_novel_finding_name"),)

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=novel_id)
    series_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_series.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(20))
    name: Mapped[str] = mapped_column(String(255))
    name_key: Mapped[str] = mapped_column(CHAR(64))
    description: Mapped[str] = mapped_column(Text)
    evidence: Mapped[list] = mapped_column(JSON)
    lock_design: Mapped[bool] = mapped_column(default=False, server_default="0")
    asset_id: Mapped[str | None] = mapped_column(CHAR(36), ForeignKey("assets.id", ondelete="SET NULL"))


class NovelIllustration(Base):
    __tablename__ = "novel_illustrations"
    __table_args__ = (UniqueConstraint("chapter_id", "position", name="uq_novel_illustration_position"),)

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=novel_id)
    chapter_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_chapters.id", ondelete="CASCADE"))
    position: Mapped[int]
    paragraph_number: Mapped[int | None]
    filename: Mapped[str] = mapped_column(String(255))
    original_path: Mapped[str | None] = mapped_column(String(1000))
    alt: Mapped[str | None] = mapped_column(Text)
    caption: Mapped[str | None] = mapped_column(Text)
    object_key: Mapped[str] = mapped_column(String(500))
    digest: Mapped[str] = mapped_column(CHAR(64))
    mime_type: Mapped[str] = mapped_column(String(50))
    role: Mapped[str] = mapped_column(String(20), default="illustration")
    status: Mapped[str] = mapped_column(String(20), default="pending")
    suggestions: Mapped[list] = mapped_column(JSON, default=list)
    assignment: Mapped[str | None] = mapped_column(String(20))
    asset_id: Mapped[str | None] = mapped_column(CHAR(36), ForeignKey("assets.id", ondelete="SET NULL"))
    asset_image_id: Mapped[str | None] = mapped_column(CHAR(36), ForeignKey("asset_images.id", ondelete="SET NULL"))
    error: Mapped[str | None] = mapped_column(Text)
    recognition_token: Mapped[str | None] = mapped_column(CHAR(36))
    recognition_lease_until: Mapped[datetime | None] = mapped_column(DateTime())


class NovelStyleReference(Base):
    __tablename__ = "novel_style_references"
    __table_args__ = (UniqueConstraint("series_id", "digest", name="uq_novel_style_reference_digest"),)

    id: Mapped[str] = mapped_column(CHAR(36), primary_key=True, default=novel_id)
    series_id: Mapped[str] = mapped_column(CHAR(36), ForeignKey("novel_series.id", ondelete="CASCADE"))
    filename: Mapped[str] = mapped_column(String(255))
    object_key: Mapped[str] = mapped_column(String(500))
    digest: Mapped[str] = mapped_column(CHAR(64))
    mime_type: Mapped[str] = mapped_column(String(50))
    created_at: Mapped[datetime] = mapped_column(DateTime(), server_default=func.now())
