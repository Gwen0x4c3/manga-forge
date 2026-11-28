from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.storyboard import Panel

# Accept common BCP 47 language tags including script and regional variants.
OutputLanguage = Annotated[str, Field(min_length=2, max_length=35, pattern=r"^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$")]


class VisualProfile(BaseModel):
    image_backend: Literal["", "codex_imagegen"] = ""
    output_language: OutputLanguage = "zh-CN"
    world: str = Field("", max_length=500)
    era: str = Field("", max_length=500)
    region: str = Field("", max_length=500)
    color_mode: Literal["monochrome", "limited", "color"] = "monochrome"
    style: str = Field("", max_length=2000)
    cast_notes: str = Field("", max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=40)


class PlanRequest(BaseModel):
    chapter_ids: list[str] = Field(min_length=1, max_length=250)
    episode_count: int = Field(ge=1, le=100)
    pages_per_episode: int = Field(ge=1, le=24)


class SourceRange(BaseModel):
    chapter_id: str
    start: int = Field(ge=1)
    end: int = Field(ge=1)

    @model_validator(mode="after")
    def ordered(self):
        if self.end < self.start:
            raise ValueError("结束段须位于起始段之后")
        return self


class EpisodeOutline(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    synopsis: str = Field(default="", max_length=4000)
    sources: list[SourceRange] = Field(min_length=1, max_length=250)


class AssetChoice(BaseModel):
    id: str
    description: str = Field(max_length=4000)
    locked: bool


class PlanEdit(BaseModel):
    episodes: list[EpisodeOutline] = Field(min_length=1, max_length=100)
    assets: list[AssetChoice]


class AdaptedPanel(Panel):
    source_numbers: list[int] = Field(min_length=1, description="Local source paragraph numbers supporting this panel")
    visible_asset_numbers: list[int] = Field(
        description="Numbers of visible characters, locations and props from the supplied catalog"
    )


class AdaptedPage(BaseModel):
    layout: Literal[
        "splash", "2_vertical", "2_cinematic", "3_panels", "3_vertical", "2x2", "4_manga_dynamic", "5_panels"
    ]
    panels: list[AdaptedPanel] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def layout_count(self):
        counts = {
            "splash": 1,
            "2_vertical": 2,
            "2_cinematic": 2,
            "3_panels": 3,
            "3_vertical": 3,
            "2x2": 4,
            "4_manga_dynamic": 4,
            "5_panels": 5,
        }
        if len(self.panels) != counts[self.layout]:
            raise ValueError("layout does not fit the panel count")
        return self
