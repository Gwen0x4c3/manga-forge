from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.layout_engine import LayoutEngine
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.episode import Episode
from app.models.novel import NovelChapter, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.schemas.novel_adaptation import AssetVisualDetails, PanelRenderEdits, SourceRange, VisualProfile
from app.services.generation_service import get_latest_storyboard
from app.services.novel_adaptation import apply_series_asset_library
from app.services.novel_asset_details import VISUAL_ASSET_TYPES
from app.services.novel_asset_readiness import outline_readiness, storyboard_readiness
from app.services.novel_render import preview_novel_panels
from app.services.novel_source import get_paragraphs

router = APIRouter()


class PreviewPanel(PanelRenderEdits):
    panel_id: str
    prompt: str
    negative_prompt: str | None = None
    novel_asset_ids: list[str] = Field(default_factory=list)
    source_refs: list[SourceRange] = Field(default_factory=list)


class PreviewPage(BaseModel):
    page_number: int | None = None
    layout: str = "2x2"
    panels: list[PreviewPanel]


class PreviewAsset(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    name: str
    type: str
    description: str
    locked: bool


class PreviewStoryboard(BaseModel):
    reading_direction: str = "ltr"
    pages: list[PreviewPage]
    novel_visual_profile: dict
    novel_assets: list[PreviewAsset]


class PreviewRequest(BaseModel):
    storyboard: PreviewStoryboard | None = None


@router.post("/episodes/{episode_id}/render-preview")
async def preview_episode_render(
    episode_id: str, request: PreviewRequest, db: AsyncSession = Depends(get_db),
):
    episode = await db.get(Episode, episode_id)
    if episode is None:
        raise HTTPException(404, "漫画话不存在")
    if episode.source != "novel":
        raise HTTPException(422, "只有小说改编话可预览此生图方案")
    try:
        board = request.storyboard
        if board is None:
            saved = await get_latest_storyboard(db, episode_id)
            if saved is None:
                raise HTTPException(409, "请先生成分镜")
            board = PreviewStoryboard.model_validate(saved.content)
        preview = await preview_novel_panels(db, episode.project_id, board.model_dump())
        engine = LayoutEngine()
        preview["pages"] = [
            {
                "page_number": page.page_number or idx,
                "boxes": [
                    engine.relative_box(panel.panel_id, box)
                    for panel, box in zip(
                        page.panels, engine.panel_boxes(page.layout, len(page.panels), board.reading_direction)
                    )
                ],
            }
            for idx, page in enumerate(board.pages, 1)
        ]
        return preview
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.patch("/series/{project_id}/assets/{asset_id}/visual-details")
async def update_asset_visual_details(
    project_id: str, asset_id: str, data: AssetVisualDetails, db: AsyncSession = Depends(get_db),
):
    asset = await db.scalar(
        select(Asset).where(
            Asset.id == asset_id, Asset.project_id == project_id, Asset.type.in_(VISUAL_ASSET_TYPES),
            Asset.project_id.in_(select(NovelSeries.id)),
        ).with_for_update()
    )
    if asset is None:
        raise HTTPException(404, "小说资产不存在")
    updates = data.model_dump(exclude_none=True)
    tags = dict(asset.tags or {})
    if "description" in updates:
        asset.description = updates["description"]
        tags["novel_art_direction"] = updates["description"]
    if "visual_tags" in updates:
        tags["visual_tags"] = updates["visual_tags"]
    if updates:
        tags["novel_visual_details"] = {**tags.get("novel_visual_details", {}), **updates}
        asset.tags = tags
        await db.commit()
    return {
        "asset_id": asset.id,
        "description": tags.get("novel_art_direction", asset.description or ""),
        "visual_tags": tags.get("visual_tags", []),
    }


@router.get("/chapters/{chapter_id}/asset-readiness")
async def chapter_asset_readiness(chapter_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(NovelChapter, NovelSeries).join(NovelVolume, NovelVolume.id == NovelChapter.volume_id)
        .join(NovelSeries, NovelSeries.id == NovelVolume.series_id).where(NovelChapter.id == chapter_id)
    )
    row = result.one_or_none()
    if not row:
        raise HTTPException(404, "小说章节不存在")
    chapter, series = row
    if chapter.analysis_status != "completed":
        return {"basis": "chapter", "suggestions": []}
    entries = {}
    for finding in (chapter.analysis or {}).get("findings", []):
        if not finding.get("asset_id") or finding["kind"] not in VISUAL_ASSET_TYPES:
            continue
        entry = entries.setdefault(finding["asset_id"], {
            "id": finding["asset_id"], "name": finding["name"], "type": finding["kind"],
            "description": finding.get("description", ""), "locked": False, "appearances": {chapter_id: []},
        })
        entry["locked"] |= bool(finding.get("lock_design"))
        entry["appearances"][chapter_id].extend(finding.get("paragraph_numbers", []))
    paragraphs = await get_paragraphs(db, chapter_id)
    await apply_series_asset_library(db, series.id, entries, paragraphs)
    end = paragraphs[-1].number if paragraphs else 0
    return await outline_readiness(
        db, series.id, list(entries.values()), [{"chapter_id": chapter_id, "start": 1, "end": end}],
        VisualProfile.from_saved(series.visual_profile).model_dump(), basis="chapter",
    )


async def episode_readiness(db, episode_id, draft=None):
    episode = await db.get(Episode, episode_id)
    if episode is None:
        raise HTTPException(404, "漫画话不存在")
    if episode.source != "novel":
        raise HTTPException(422, "只有小说改编话可检查资产")
    if draft is None:
        saved = await get_latest_storyboard(db, episode_id)
        if saved is None:
            return {"basis": "outline", "suggestions": []}
        draft = saved.content
    try:
        return await storyboard_readiness(db, episode.project_id, draft)
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/episodes/{episode_id}/asset-readiness")
async def saved_episode_asset_readiness(episode_id: str, db: AsyncSession = Depends(get_db)):
    return await episode_readiness(db, episode_id)


@router.post("/episodes/{episode_id}/asset-readiness")
async def draft_episode_asset_readiness(episode_id: str, request: PreviewRequest, db: AsyncSession = Depends(get_db)):
    return await episode_readiness(db, episode_id, request.storyboard.model_dump() if request.storyboard else None)


@router.get("/series/{project_id}/plans/{plan_id}/episodes/{index}/asset-readiness")
async def planned_episode_asset_readiness(
    project_id: str, plan_id: str, index: int, db: AsyncSession = Depends(get_db),
):
    plan = await db.get(NovelAdaptation, plan_id)
    if not plan or plan.project_id != project_id or not 0 <= index < len(plan.payload["episodes"]):
        raise HTTPException(404, "漫画话不存在")
    episode = plan.payload["episodes"][index]
    if episode_id := episode.get("episode_id"):
        saved = await get_latest_storyboard(db, episode_id)
        if saved is not None:
            return await episode_readiness(db, episode_id, saved.content)
    return await outline_readiness(
        db, project_id, plan.payload["assets"], episode["sources"], plan.payload["visual_profile"],
    )
