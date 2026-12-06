from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.storyboard import Dialogue, Panel

# Accept common BCP 47 language tags including script and regional variants.
OutputLanguage = Annotated[str, Field(min_length=2, max_length=35, pattern=r"^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$")]
StylePreset = Literal["manga_ink", "anime_cel", "anime_key_visual", "custom"]


class OriginalCharacterDesign(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    framing: Literal["half_body", "full_body"]
    reason: str = Field(min_length=1, max_length=400, description="查找结果及需要固定形象的原因")
    design_notes: str = Field("", max_length=1200, description="本次改编原创的辨识特征")


class CharacterDesignResult(BaseModel):
    asset_id: str
    status: Literal["created", "reused"]
    image_id: str
    image_url: str
    source: str
    framing: Literal["half_body", "full_body"] | None
    source_url: str | None
    source_note: str | None


class VisualProfile(BaseModel):
    max_auto_redraws: int = Field(default=1, ge=0, le=2)
    image_backend: Literal["", "codex_imagegen", "antigravity"] = ""
    output_language: OutputLanguage = "zh-CN"
    world: str = Field("", max_length=500)
    era: str = Field("", max_length=500)
    region: str = Field("", max_length=500)
    color_mode: Literal["monochrome", "limited", "color"] = "color"
    style_preset: StylePreset = "anime_cel"
    style_reference_ids: list[Annotated[str, Field(min_length=1, max_length=80)]] = Field(
        default_factory=list, max_length=3
    )
    style: str = Field("", max_length=2000)
    cast_notes: str = Field("", max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=40)

    @field_validator("style_reference_ids")
    @classmethod
    def unique_style_references(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("画风参考图重复")
        return ids

    @classmethod
    def from_saved(cls, profile):
        # Existing books with an art direction keep their previous palette and freeform style.
        if profile and "style_preset" not in profile:
            profile = {"color_mode": "monochrome", **profile, "style_preset": "custom"}
        return cls.model_validate(profile or {})


class PlanRequest(BaseModel):
    chapter_ids: list[str] = Field(min_length=1, max_length=250)
    episode_count: int | None = Field(default=None, ge=1, le=100)
    pages_per_episode: int | None = Field(default=None, ge=1, le=50)

    @model_validator(mode="after")
    def manual_targets(self):
        if (self.episode_count is None) != (self.pages_per_episode is None):
            raise ValueError("手动分话需同时指定漫画话数和每话页数")
        return self


class SourceRange(BaseModel):
    chapter_id: str
    start: int = Field(ge=1)
    end: int = Field(ge=1)

    @model_validator(mode="after")
    def ordered(self):
        if self.end < self.start:
            raise ValueError("结束段须位于起始段之后")
        return self


class ProductionRequest(PlanRequest):
    first_paragraph: int = Field(default=1, ge=1)
    last_paragraph: int | None = Field(default=None, ge=1)


class EpisodeOutline(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    synopsis: str = Field(default="", max_length=4000)
    sources: list[SourceRange] = Field(min_length=1, max_length=250)


class AssetChoice(BaseModel):
    id: str
    description: str = Field(max_length=4000)
    locked: bool
    manga_asset_id: str | None = Field(default=None, min_length=1, max_length=36)


class PlanEdit(BaseModel):
    episodes: list[EpisodeOutline] = Field(min_length=1, max_length=100)
    assets: list[AssetChoice]


class ScriptLine(Dialogue):
    type: Literal["speech", "offscreen", "thought", "shout", "whisper", "narration", "sfx"] = "speech"
    text: str = Field(min_length=1)
    carries_motive: bool = False
    speech_act: Literal["request", "refusal", "commitment", "admission", "question"] | None = None

    @field_validator("text", mode="before")
    @classmethod
    def unwrap_prose_speech(cls, value):
        if isinstance(value, str):
            value = value.strip()
            if (value[:1], value[-1:]) in (("「", "」"), ("『", "』")):
                value = value[1:-1].strip()
        return value


class ThumbnailPanel(BaseModel):
    shot: str = Field(min_length=1, description="One visible instant. State what the reader can see.")
    lines: list[ScriptLine] = Field(description="Final print lettering in reading order; [] for silence")


class NovelPageScript(BaseModel):
    page_kind: Literal["reveal", "exchange", "interior", "action", "transition"]
    recognition_name: str = Field(default="", description="Name the viewer thinks they recognize, in print language")
    private_motive: str = Field(default="", description="Essential feeling or motive the image alone cannot express")
    change: str = Field(min_length=1, description="What the reader learns, feels or mistakenly believes")
    leave_off_page: str = Field(description="Source details to omit or entrust entirely to the art")
    panels: list[ThumbnailPanel] = Field(min_length=1, max_length=7)

    def spoken_turns(self):
        return {
            (line.speaker.strip().casefold(), line.speech_act)
            for panel in self.panels for line in panel.lines
            if line.speech_act and line.type in {"speech", "offscreen", "shout", "whisper"}
        }

    @model_validator(mode="after")
    def keep_subjective_recognition(self):
        name = self.recognition_name.strip().casefold()
        lettering = [line.text for panel in self.panels for line in panel.lines if line.type != "sfx"]
        if name and not any(name in text.casefold() for text in lettering):
            raise ValueError("Put the viewpoint character's recognition_name in their short reaction line.")
        return self


class AdaptedPanel(Panel):
    prompt: str = Field(description=(
        "English shot brief for unlettered art: subject, framing, gesture, eyeline and focal detail. "
        "Identity references and the book's drawing technique and palette are attached by the renderer."
    ))
    source_numbers: list[int] = Field(min_length=1, description="Local source paragraph numbers supporting this panel")
    visible_asset_numbers: list[int] = Field(
        description="Numbers of visible characters, locations and props from the supplied catalog"
    )


class AdaptedPage(BaseModel):
    layout: Literal[
        "splash", "2_vertical", "2_cinematic", "3_panels", "3_reveal", "3_vertical", "3_reaction_strip",
        "2x2", "4_manga_dynamic", "5_panels", "6_panels", "7_panels"
    ]
    panels: list[AdaptedPanel] = Field(min_length=1, max_length=7)

    @model_validator(mode="after")
    def layout_count(self):
        counts = {
            "splash": 1,
            "2_vertical": 2,
            "2_cinematic": 2,
            "3_panels": 3,
            "3_reveal": 3,
            "3_vertical": 3,
            "3_reaction_strip": 3,
            "2x2": 4,
            "4_manga_dynamic": 4,
            "5_panels": 5,
            "6_panels": 6,
            "7_panels": 7,
        }
        if len(self.panels) != counts[self.layout]:
            raise ValueError("layout does not fit the panel count")
        return self


class PanelAssetReference(BaseModel):
    asset_id: str = Field(min_length=1, max_length=80)
    image_id: str | None = Field(default=None, min_length=1, max_length=80)
    role: Literal["primary", "illustration", "identity"] | None = None


class PanelRenderEdits(BaseModel):
    novel_reference_assets: list[PanelAssetReference] | None = Field(default=None, max_length=8)
    novel_style_reference_ids: list[Annotated[str, Field(min_length=1, max_length=80)]] | None = Field(
        default=None, max_length=3,
    )

    @model_validator(mode="after")
    def unique_references(self):
        asset_ids = [choice.asset_id for choice in self.novel_reference_assets or []]
        style_ids = self.novel_style_reference_ids or []
        if len(set(asset_ids)) != len(asset_ids) or len(set(style_ids)) != len(style_ids):
            raise ValueError("同一分格的参考图不可重复")
        return self


class AssetVisualDetails(BaseModel):
    description: Annotated[str, Field(max_length=4000)] | None = None
    visual_tags: list[Annotated[str, Field(max_length=160)]] | None = Field(default=None, max_length=40)
    acting_notes: Annotated[str, Field(max_length=1000)] | None = None

    @field_validator("description", "acting_notes")
    @classmethod
    def trim_description(cls, description):
        return description.strip() if description is not None else None

    @field_validator("visual_tags")
    @classmethod
    def clean_tags(cls, tags):
        return list(dict.fromkeys(tag.strip() for tag in tags if tag.strip())) if tags is not None else None
