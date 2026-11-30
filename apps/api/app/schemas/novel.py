from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

FindingKind = Literal["character", "location", "item", "fact", "foreshadow"]
ForeshadowStage = Literal["planted", "echoed", "resolved"]


class SeriesCreate(BaseModel):
    project_id: str
    title: str | None = Field(default=None, max_length=255)


class VolumeMetadata(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    number: int | None = Field(default=None, ge=1, le=2_147_483_647)


class VolumeImport(VolumeMetadata):
    text: str


class EpubImport(VolumeMetadata):
    data: bytes
    filename: str


class SourceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str


class SeriesResponse(SourceResponse):
    title: str
    visual_profile: dict | None
    created_at: datetime
    updated_at: datetime


class ParagraphResponse(SourceResponse):
    chapter_id: str
    number: int
    text: str


class ChapterSummary(SourceResponse):
    volume_id: str
    number: int
    title: str
    analysis_status: Literal["pending", "running", "completed", "failed", "not_applicable"]
    analysis_error: str | None


class IllustrationSuggestion(BaseModel):
    asset_id: str
    name: str
    confidence: float = Field(ge=0, le=1)
    reason: str = Field(min_length=1, max_length=1000)


class IllustrationResponse(SourceResponse):
    chapter_id: str
    position: int
    paragraph_number: int | None
    filename: str
    original_path: str | None
    alt: str | None
    caption: str | None
    image_url: str
    mime_type: str
    role: Literal["illustration", "cover"]
    status: Literal["pending", "running", "assigned", "unassigned", "failed"]
    suggestions: list[IllustrationSuggestion]
    assignment: Literal["manual", "vision"] | None
    asset_id: str | None
    asset_image_id: str | None
    error: str | None


class IllustrationAssignment(BaseModel):
    asset_id: str | None


class ChapterResponse(ChapterSummary):
    analysis: dict | None
    paragraph_count: int
    paragraphs: list[ParagraphResponse]
    illustrations: list[IllustrationResponse] = Field(default_factory=list)


class VolumeResponse(SourceResponse):
    series_id: str
    number: int
    title: str
    chapters: list[ChapterSummary]


class FindingResponse(SourceResponse):
    series_id: str
    kind: FindingKind
    name: str
    description: str
    evidence: list[dict]
    lock_design: bool
    asset_id: str | None


class SeriesDetail(SeriesResponse):
    volumes: list[VolumeResponse]
    findings: list[FindingResponse]


class SourceQuote(BaseModel):
    paragraph_number: int = Field(ge=1)
    sentence_number: int | None = Field(None, ge=1)
    quote: str | None = Field(None, min_length=1, max_length=1500)


class ExtractedScene(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    summary: str = Field(min_length=1, max_length=3000)
    evidence: list[SourceQuote] = Field(min_length=1, max_length=30)


class ExtractedFinding(BaseModel):
    kind: FindingKind
    name: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1, max_length=1500)
    aliases: list[Annotated[str, Field(min_length=1, max_length=255)]] = Field(default_factory=list, max_length=16)
    previous_names: list[Annotated[str, Field(min_length=1, max_length=255)]] = Field(
        default_factory=list, max_length=8,
    )
    stage: ForeshadowStage | None = None
    lock_design: bool = False
    evidence: list[SourceQuote] = Field(min_length=1, max_length=30)


class ChapterExtraction(BaseModel):
    summary: str = Field(min_length=1, max_length=3000)
    scenes: list[ExtractedScene] = Field(min_length=1)
    findings: list[ExtractedFinding]


class BulkUnderstandingRequest(BaseModel):
    volume_id: str | None = None


class BulkUnderstandingQueued(BaseModel):
    task_id: str
    chapter_count: int


class BulkUnderstandingStatus(BaseModel):
    status: Literal["queued", "running", "retrying", "completed", "failed"]
    chapter_count: int | None = None
    completed_count: int | None = None
    chapter_id: str | None = None
    volume_id: str | None = None
    error: str | None = None
