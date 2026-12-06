from copy import deepcopy
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.llm import ensure_llm_configured
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.generation_run import GenerationRun
from app.models.novel import NovelIllustration, NovelSeries
from app.models.novel_adaptation import NovelAdaptation, NovelContinuationEpisode
from app.models.project import Project
from app.schemas.novel_adaptation import PlanEdit, PlanRequest, ProductionRequest, VisualProfile
from app.services import episode_service, generation_service
from app.services.continuation_art import continuation_character_options, remap_continuation_characters
from app.services.novel_adaptation import (
    episode_visual_profile,
    fingerprint,
    freeze_source_text,
    load_source,
    make_plan,
    next_production,
    plan_key,
    populate_assets,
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
    edition = select(func.coalesce(
        NovelAdaptation.payload["source_series_id"].as_string(), NovelAdaptation.project_id,
    )).where(NovelAdaptation.id == plan_id, NovelAdaptation.project_id == project_id).scalar_subquery()
    await db.scalar(select(NovelSeries.id).where(NovelSeries.id == edition).with_for_update())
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
    return await _create_plan(db, project_id, request, automatic=False)


@router.post("/produce", status_code=202)
async def produce_first(project_id: str, request: ProductionRequest, db: AsyncSession = Depends(get_db)):
    plan = await _create_plan(db, project_id, request, automatic=True)
    return await generate(project_id, plan["id"], 0, True, db, automatic=True)


@router.get("/next-production")
async def suggest_next(project_id: str, db: AsyncSession = Depends(get_db)):
    await series_row(db, project_id)
    return await next_production(db, project_id)


async def _create_plan(db, project_id, request, *, automatic):
    await series_row(db, project_id)
    if not automatic:
        await load_source(db, project_id, request.chapter_ids)
        pending = await db.scalars(
            select(NovelIllustration.id).where(
                NovelIllustration.chapter_id.in_(request.chapter_ids),
                NovelIllustration.status.in_(("pending", "running")),
            )
        )
        for illustration_id in list(pending):
            if (await recognize_one(db, illustration_id)).status == "running":
                raise HTTPException(409, "所选章节的插图正在识别，请稍后再生成分话方案")
    # Reset the read snapshot before acquiring the same lock as chapter and identity updates.
    await db.commit()
    series = await db.get(NovelSeries, project_id, with_for_update=True, populate_existing=True)
    if not series:
        raise HTTPException(404, "小说项目已删除")
    chapters, paragraphs = await load_source(db, project_id, request.chapter_ids, require_analysis=not automatic)
    if automatic:
        first, last = chapters[0].id, chapters[-1].id
        keys = {(p.chapter_id, p.number) for p in paragraphs}
        if (first, request.first_paragraph) not in keys or (
            request.last_paragraph is not None and (last, request.last_paragraph) not in keys
        ):
            raise HTTPException(422, "所选正文的起止段落不存在")
        paragraphs = [
            p for p in paragraphs if (p.chapter_id != first or p.number >= request.first_paragraph)
            and (p.chapter_id != last or request.last_paragraph is None or p.number <= request.last_paragraph)
        ]
    payload = make_plan(chapters, paragraphs, request.episode_count, request.pages_per_episode,
                        series.visual_profile, allow_short=automatic)
    await populate_assets(db, project_id, payload, paragraphs, only_selected=automatic)
    if automatic:
        freeze_source_text(payload, paragraphs)
        payload["prepare_source"] = True
        payload["production_key"] = fingerprint([
            [c.id for c in chapters], [(p.chapter_id, p.number, p.text) for p in paragraphs],
            request.episode_count, request.pages_per_episode,
        ])
    payload["plan_key"] = plan_key(payload)
    key = "production_key" if automatic else "plan_key"
    previous = await db.scalar(
        select(NovelAdaptation)
        .where(
            NovelAdaptation.project_id == project_id,
            NovelAdaptation.payload[key].as_string() == payload[key],
        )
        .limit(1)
    )
    if previous:
        reserved = {ep["reserved_id"] for ep in previous.payload["episodes"] if ep.get("reserved_id")}
        if not reserved or reserved == set(await db.scalars(select(Episode.id).where(Episode.id.in_(reserved)))):
            return {"id": previous.id, **previous.payload}
        # The episode editor can delete an individual reservation. Keep the old plan's history.
        previous.payload = {k: v for k, v in previous.payload.items() if k not in {"plan_key", key}}
    row = NovelAdaptation(project_id=project_id, payload=payload)
    db.add(row)
    await db.commit()
    return {"id": row.id, **payload}


@router.get("/plans/{plan_id}/manga-characters")
async def manga_character_options(project_id: str, plan_id: str, db: AsyncSession = Depends(get_db)):
    row = await db.scalar(select(NovelAdaptation).where(
        NovelAdaptation.id == plan_id, NovelAdaptation.project_id == project_id,
    ))
    if not row or not (link := row.payload.get("continuation")):
        raise HTTPException(404, "续画方案不存在")
    try:
        return await continuation_character_options(db, project_id, link)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.put("/plans/{plan_id}")
async def edit_plan(project_id: str, plan_id: str, request: PlanEdit, db: AsyncSession = Depends(get_db)):
    row = await plan_row(db, project_id, plan_id)
    if any(ep.get("episode_id") or ep.get("reserved_id") for ep in row.payload["episodes"]):
        raise HTTPException(409, "方案已生成漫画话，请建立新方案或在漫画编辑器调整")
    updated = validate_edit(row.payload, request)
    if link := row.payload.get("continuation"):
        approved = []
        for old_spec in row.payload["episodes"]:
            try:
                passage = await episode_paragraphs(db, old_spec, series_id=link["series_id"])
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
            if old_spec.get("source_digest") and fingerprint([p.text for p in passage]) != old_spec["source_digest"]:
                raise HTTPException(409, "原著正文已有修订，请重新核对接续位置")
            approved.extend(passage)
        freeze_source_text(updated, approved)
        current_mappings = {entry["id"]: entry.get("manga_asset_id") for entry in row.payload["assets"]}
        changes = {
            asset.id: asset.manga_asset_id for asset in request.assets
            if "manga_asset_id" in asset.model_fields_set and current_mappings[asset.id] != asset.manga_asset_id
        }
        if changes:
            try:
                updated = await remap_continuation_characters(db, project_id, updated, changes)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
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
    if changed and not row.payload.get("continuation"):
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
    db: AsyncSession = Depends(get_db), storyboard_memory_id: str | None = None, automatic: bool = False,
):
    from app.routers.generation import celery_client

    row = await plan_row(db, project_id, plan_id)
    plan = deepcopy(row.payload)
    if index < 0 or index >= len(plan["episodes"]):
        raise HTTPException(404, "漫画话不存在")
    spec = plan["episodes"][index]
    if spec.get("reserved_id") and not await db.get(Episode, spec["reserved_id"]):
        raise HTTPException(409, "该漫画话已删除，请建立新方案")
    previous = await db.get(GenerationRun, spec["run_id"]) if spec.get("run_id") else None
    if automatic and (not render or storyboard_memory_id):
        raise HTTPException(422, "自动成稿需要完整绘制本话")
    if storyboard_memory_id and not render:
        raise HTTPException(422, "确认版本只适用于生图")
    previous_params = (previous.params or {}) if previous else {}
    if previous and previous.status in ("queued", "running"):
        if automatic and not previous_params.get("render"):
            raise HTTPException(409, "本话的分镜任务正在运行")
        if storyboard_memory_id and previous_params.get("storyboard_memory_id") != storyboard_memory_id:
            raise HTTPException(409, "当前漫画话有生成任务正在运行")
        return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
    if previous and previous.status == "succeeded" and not render:
        return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
    if automatic and previous and previous.status == "succeeded" and previous_params.get("render"):
        return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
    link = plan.get("continuation")
    if link and not await db.get(NovelSeries, link["series_id"]):
        raise HTTPException(409, "关联原著已删除，现有成稿可继续阅读")
    # Reserve numbers in reading order, even when the user opens the last episode first.
    if not spec.get("reserved_id"):
        await db.scalar(select(Project).where(Project.id == project_id).with_for_update())
        branch_query = select(Branch).where(Branch.project_id == project_id)
        branch_query = branch_query.where(Branch.id == link["branch_id"] if link else Branch.is_default.is_(True))
        branch = await db.scalar(branch_query)
        if not branch:
            raise HTTPException(409, "生成目标分支不存在")
        number = await episode_service.get_next_episode_number(db, project_id, branch.id)
        parent_id = None
        if link:
            parent = await db.get(Episode, link["parent_episode_id"])
            if not parent or parent.project_id != project_id:
                raise HTTPException(409, "接续的漫画话已删除，请重新选择起点")
            parent_id = parent.id
            if parent.branch_id == branch.id and number > int(parent.number) + 1:
                # A second plan may already have appended to this branch since both were previewed.
                branch = Branch(
                    id=str(uuid4()), project_id=project_id, name=branch.name, is_default=False,
                    base_branch_id=parent.branch_id, base_episode_id=parent.id,
                )
                db.add(branch)
                await db.flush()
                link["branch_id"] = branch.id
                plan["plan_key"] = plan_key(plan)
                number = int(parent.number) + 1
            number = max(number, int(parent.number) + 1)
        for j, part in enumerate(plan["episodes"]):
            episode = Episode(
                id=str(uuid4()),
                project_id=project_id,
                branch_id=branch.id,
                number=number + j,
                label=str(int(number) + j),
                source="novel",
                parent_episode_id=parent_id,
                status="draft",
                title=part["title"],
            )
            db.add(episode)
            if link:
                await db.flush()
                db.add(NovelContinuationEpisode(episode_id=episode.id, plan_id=row.id, series_id=link["series_id"]))
                parent_id = episode.id
            part["reserved_id"] = episode.id
        await db.flush()
    eid = spec["reserved_id"]
    episode = await db.get(Episode, eid, with_for_update=True, populate_existing=True)
    if not episode or episode.project_id != project_id:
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
    if automatic:
        series = await series_row(db, plan.get("source_series_id") or project_id)
        profile = VisualProfile.from_saved(series.visual_profile)
        params.update(automatic=True, phase="source" if plan.get("prepare_source") else "storyboard",
                      auto_redraw_limit=profile.max_auto_redraws, auto_image_backend=profile.image_backend)
    if "page_count" in spec:
        params["page_count"] = spec["page_count"]
    if render and board:
        snapshot = await refresh_render_board(db, project_id, board.content, episode=episode)
        if (
            previous and previous.status == "succeeded" and previous_params.get("render")
            and (not storyboard_memory_id or previous_params.get("storyboard_memory_id") == storyboard_memory_id)
            and previous_params.get("storyboard_snapshot") == snapshot
        ):
            return {"episode_id": previous.episode_id, "run_id": previous.id, "status": previous.status}
        params.update(storyboard_memory_id=board.id, storyboard_snapshot=snapshot, page_count=len(snapshot["pages"]))
    if automatic and previous and previous.status == "failed" and previous_params.get("automatic"):
        # Resume the same child render and its durable redraw allowance after a failure.
        run = previous
        run.params = {**previous_params, "auto_image_backend": params["auto_image_backend"]}
        run.status, run.error, run.finished_at = "queued", None, None
    else:
        run = GenerationRun(id=str(uuid4()), episode_id=eid, stage="novel_adapt", status="queued", params=params)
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
