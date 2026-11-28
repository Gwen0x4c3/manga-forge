from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.schemas.novel_adaptation import StylePreset

MAX_STYLE_REFERENCES = 3
ReferenceId = Annotated[str, StringConstraints(min_length=1, max_length=36)]
StyleTag = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class StyleReferenceResponse(BaseModel):
    id: str
    filename: str
    image_url: str
    source: Literal["upload", "book"]


class StyleAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reference_ids: list[ReferenceId] = Field(default_factory=list, max_length=MAX_STYLE_REFERENCES)


class StyleAssessment(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    style_preset: StylePreset
    style: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
    tags: list[StyleTag] = Field(min_length=1, max_length=12)
    color_mode: Literal["color", "limited", "monochrome"]


class StyleAnalysisResponse(StyleAssessment):
    reference_ids: list[ReferenceId] = Field(max_length=MAX_STYLE_REFERENCES)
