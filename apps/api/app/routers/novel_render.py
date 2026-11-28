from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.layout_engine import LayoutEngine
from app.dependencies import get_db
from app.models.episode import Episode
from app.schemas.novel_adaptation import PanelRenderEdits, SourceRange
from app.services.generation_service import get_latest_storyboard
from app.services.novel_render import preview_novel_panels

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
