from copy import deepcopy
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.llm import ensure_llm_configured
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.generation_run import GenerationRun
from app.models.novel import NovelIllustration, NovelSeries
from app.models.novel_adaptation import NovelAdaptation
from app.models.project import Project
from app.schemas.novel_adaptation import PlanEdit, PlanRequest, VisualProfile
from app.services import episode_service, generation_service
from app.services.novel_adaptation import (
    apply_series_asset_library,
    episode_visual_profile,
    load_source,
    make_plan,
    plan_key,
    validate_edit,
)
from app.services.novel_illustrations import recognize_one
from app.services.novel_pacing import revised_serial_pages
from app.services.novel_render import novel_art_run_active, refresh_render_board
from app.services.novel_storyboard import episode_paragraphs
from app.services.novel_style import resolve_style_references

router = APIRouter(prefix="/series/{project_id}")


async def series_row(db, project_id):
    row = await db.get(NovelSeries, project_id)
    if not row:
        raise HTTPException(404, "请先导入小说")
    return row


async def plan_row(db, project_id, plan_id):
    await db.scalar(select(NovelSeries.id).where(NovelSeries.id == project_id).with_for_update())
    row = await db.scalar(
        select(NovelAdaptation)
        .where(NovelAdaptation.id == plan_id, NovelAdaptation.project_id == project_id)
        .with_for_update()
    )
    if not row:
        raise HTTPException(404, "分话方案不存在")
    return row


@router.get("/visual-profile")
async def get_profile(project_id: str, db: AsyncSession = Depends(get_db)):
    row = await series_row(db, project_id)
    return VisualProfile.from_saved(row.visual_profile)


@router.put("/visual-profile")
async def put_profile(project_id: str, profile: VisualProfile, db: AsyncSession = Depends(get_db)):
    row = await series_row(db, project_id)
    if profile.style_reference_ids:
        await resolve_style_references(db, project_id, profile.style_reference_ids)
    row.visual_profile = profile.model_dump()
    await db.commit()
    return profile


@router.get("/plans")
async def list_plans(project_id: str, db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(
        select(NovelAdaptation)
        .where(NovelAdaptation.project_id == project_id)
        .order_by(NovelAdaptation.created_at.desc(), NovelAdaptation.id.desc())
    )
    return [{"id": row.id, **row.payload} for row in rows]


@router.post("/plans", status_code=201)
async def create_plan(project_id: str, request: PlanRequest, db: AsyncSession = Depends(get_db)):
    await series_row(db, project_id)
    await load_source(db, project_id, request.chapter_ids)
    pending = list(
        await db.scalars(
            select(NovelIllustration.id).where(
                NovelIllustration.chapter_id.in_(request.chapter_ids),
                NovelIllustration.status.in_(("pending", "running")),
            )
        )
    )
    for illustration_id in pending:
        if (await recognize_one(db, illustration_id)).status == "running":
            raise HTTPException(409, "所选章节的插图正在识别，请稍后再生成分话方案")
    # Reset the read snapshot before acquiring the same lock as chapter and identity updates.
    await db.commit()
    series = await db.get(NovelSeries, project_id, with_for_update=True, populate_existing=True)
    if not series:
        raise HTTPException(404, "小说项目已删除")
    chapters, paragraphs = await load_source(db, project_id, request.chapter_ids)
    payload = make_plan(chapters, paragraphs, request.episode_count, request.pages_per_episode, series.visual_profile)
    selected = {item["id"]: item for item in payload["assets"]}
    illustrated = await db.execute(
        select(NovelIllustration, Asset)
        .join(Asset, NovelIllustration.asset_id == Asset.id)
        .where(
            Asset.project_id == project_id,
            NovelIllustration.chapter_id.in_(payload["chapter_ids"]),
            NovelIllustration.status == "assigned",
            NovelIllustration.asset_image_id.is_not(None),
        )
        .order_by(NovelIllustration.chapter_id, NovelIllustration.position)
    )
    for picture, asset in illustrated:
        entry = selected.setdefault(
            asset.id,
            {
                "id": asset.id,
                "name": asset.name,
                "type": asset.type,
                "description": asset.description or "",
                "locked": False,
                "appearances": {},
            },
        )
        if picture.paragraph_number:
            positions = entry["appearances"].setdefault(picture.chapter_id, [])
            if picture.paragraph_number not in positions:
                positions.append(picture.paragraph_number)
    await apply_series_asset_library(db, project_id, selected, paragraphs)
    payload["assets"] = list(selected.values())
    payload["plan_key"] = plan_key(payload)
    previous = await db.scalar(
        select(NovelAdaptation)
        .where(
            NovelAdaptation.project_id == project_id,
            NovelAdaptation.payload["plan_key"].as_string() == payload["plan_key"],
        )
        .limit(1)
    )
    if previous:
        reserved = {ep["reserved_id"] for ep in previous.payload["episodes"] if ep.get("reserved_id")}
        if not reserved or reserved == set(await db.scalars(select(Episode.id).where(Episode.id.in_(reserved)))):
            return {"id": previous.id, **previous.payload}
        # The episode editor can delete an individual reservation. Keep the old plan's history.
        previous.payload = {k: v for k, v in previous.payload.items() if k != "plan_key"}
    row = NovelAdaptation(project_id=project_id, payload=payload)
    db.add(row)
    await db.commit()
    return {"id": row.id, **payload}


@router.put("/plans/{plan_id}")
async def edit_plan(project_id: str, plan_id: str, request: PlanEdit, db: AsyncSession = Depends(get_db)):
    row = await plan_row(db, project_id, plan_id)
    if any(ep.get("episode_id") for ep in row.payload["episodes"]):
        raise HTTPException(409, "方案已生成漫画话，请建立新方案或在漫画编辑器调整")
    updated = validate_edit(row.payload, request)
    if row.payload.get("planning_mode") == "auto":
        for episode in updated["episodes"]:
            previous = next((ep for ep in row.payload["episodes"] if ep["sources"] == episode["sources"]), None)
            if previous:
                episode["page_count"] = previous["page_count"]
            else:
                paragraphs = await episode_paragraphs(db, episode)
                episode["page_count"] = revised_serial_pages(paragraphs)
    old = {a["id"]: a["description"] for a in row.payload["assets"]}
    changed = {a["id"]: a["description"] for a in updated["assets"] if old[a["id"]] != a["description"]}
    if changed:
        records = await db.scalars(
            select(Asset)
            .where(Asset.project_id == project_id, Asset.id.in_(changed))
            .order_by(Asset.id)
            .with_for_update()
        )
        for asset in records:
            tags = {**(asset.tags or {}), "novel_art_direction": changed[asset.id]}
            if "novel_visual_details" in tags:
                tags["novel_visual_details"] = {**tags["novel_visual_details"], "description": changed[asset.id]}
            asset.tags = tags
    row.payload = {**updated, "plan_key": plan_key(updated)}
    await db.commit()
    return {"id": row.id, **row.payload}


@router.post("/plans/{plan_id}/episodes/{index}/generate")
async def generate(
    project_id: str, plan_id: str, index: int, render: bool = False,
    db: AsyncSession = Depends(get_db), storyboard_memory_id: str | None = None,
):
    from app.routers.generation import celery_client

    row = await plan_row(db, project_id, plan_id)
    plan = deepcopy(row.payload)
    if index < 0 or index >= len(plan["episodes"]):
        raise HTTPException(404, "漫画话不存在")
    spec = plan["episodes"][index]
    previous = await db.get(GenerationRun, spec["run_id"]) if spec.get("run_id") else None
    if storyboard_memory_id and not render:
        raise HTTPException(422, "确认版本只适用于生图")
    previous_params = (previous.params or {}) if previous else {}
    if previous and previous.status in ("queued", "running"):
        if storyboard_memory_id and previous_params.get("storyboard_memory_id") != storyboard_memory_id:
            raise HTTPException(409, "当前漫画话有生成任务正在运行")
        return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
    if previous and previous.status == "succeeded" and not render:
        return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
    # Reserve numbers in reading order, even when the user opens the last episode first.
    if not spec.get("reserved_id"):
        await db.scalar(select(Project).where(Project.id == project_id).with_for_update())
        branch = await db.scalar(select(Branch).where(Branch.project_id == project_id, Branch.is_default.is_(True)))
        if not branch:
            raise HTTPException(409, "缺少项目主分支")
        number = await episode_service.get_next_episode_number(db, project_id, branch.id)
        for j, part in enumerate(plan["episodes"]):
            episode = Episode(
                id=str(uuid4()),
                project_id=project_id,
                branch_id=branch.id,
                number=number + j,
                label=str(int(number) + j),
                source="novel",
                status="draft",
                title=part["title"],
            )
            db.add(episode)
            part["reserved_id"] = episode.id
        await db.flush()
    eid = spec["reserved_id"]
    if not await db.get(Episode, eid, with_for_update=True):
        raise HTTPException(409, "该漫画话已删除，请建立新方案")
    if await novel_art_run_active(db, eid):
        raise HTTPException(409, "当前漫画话有生成任务正在运行")
    board = await generation_service.get_latest_storyboard(db, eid, for_update=True)
    if storyboard_memory_id and (not board or board.id != storyboard_memory_id):
        raise HTTPException(409, "分镜已更新，请重新预览后确认")
    if not board:
        ensure_llm_configured()
        spec["storyboard_visual_profile"] = await episode_visual_profile(db, project_id, plan, spec)

    params = {"render": render, "plan_id": plan_id, "index": index}
    if "page_count" in spec:
        params["page_count"] = spec["page_count"]
    if render and board:
        snapshot = await refresh_render_board(db, project_id, board.content)
        if (
            previous and previous.status == "succeeded" and previous_params.get("render")
            and (not storyboard_memory_id or previous_params.get("storyboard_memory_id") == storyboard_memory_id)
            and previous_params.get("storyboard_snapshot") == snapshot
        ):
            return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
        params.update(storyboard_memory_id=board.id, storyboard_snapshot=snapshot, page_count=len(snapshot["pages"]))
    run = GenerationRun(
        id=str(uuid4()),
        episode_id=eid,
        stage="novel_adapt",
        status="queued",
        params=params,
    )
    db.add(run)
    spec.update(episode_id=eid, run_id=run.id)
    row.payload = plan
    await db.commit()
    try:
        celery_client.send_task(
            "workers.tasks.novel_adaptation.produce_episode", args=(run.id,), queue="script", task_id=run.id
        )
    except Exception as exc:
        await generation_service.update_generation_run(db, run.id, "failed", error="任务分发失败")
        raise HTTPException(503, "任务分发失败，请检查 Redis 和 Worker 后重试") from exc
    return {"episode_id": eid, "run_id": run.id, "status": "queued"}
