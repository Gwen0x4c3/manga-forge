from __future__ import annotations

import base64
import io
import zipfile
from decimal import Decimal
from xml.sax.saxutils import escape as xml_escape

from celery import Celery
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import case, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.llm import ensure_llm_configured, get_active_llm_config
from app.core.provider_runtime import resolve_role_config
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generation_run import GenerationRun
from app.models.novel import NovelSeries
from app.schemas.generation import (
    BatchUnderstandRequest,
    BatchUnderstandResponse,
    ContinueFromEpisodeRequest,
    ContinueFromEpisodeResponse,
    GeneratedImageResponse,
    GenerationRunResponse,
    LayoutRequest,
    LayoutResponse,
    PanelInpaintRequest,
    PanelRerenderRequest,
    RenderRequest,
    RenderResponse,
    RenderSampleRequest,
    RenderSampleResponse,
    ScriptGenerateRequest,
    ScriptGenerateResponse,
    StoryboardUpdateRequest,
    UnderstandProgressResponse,
    UnderstandRequest,
    UnderstandResponse,
)
from app.services import episode_service, generation_service, render_agent, storage_service
from app.services.continuation_art import episode_continuation_art
from app.services.novel_identity import board_asset_ids
from app.services.novel_render import novel_art_run_active, numbered_pages, refresh_render_board

router = APIRouter()
celery_client = Celery(
    "mangaforge-api",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
)


# Workers may consume the storyboard, drawing and lettering queues independently.
celery_client.conf.task_routes = {
    "workers.pipelines.continue_pipeline.run_continue": {"queue": "script"},
    "workers.tasks.script_gen.generate_script": {"queue": "script"},
    "workers.tasks.render.render_episode": {"queue": "render"},
    "workers.tasks.layout.layout_episode": {"queue": "layout"},
}


def _dispatch_task(task_name: str, *args):
    return celery_client.send_task(task_name, args=args)


async def _lock_novel_episode_identity(db: AsyncSession, episode_id: str) -> str | None:
    source = select(case((Episode.continuation_plan_id.is_not(None), Episode.source_series_id),
                         else_=Episode.project_id)).where(
        Episode.id == episode_id, Episode.source == "novel",
    ).scalar_subquery()
    return await db.scalar(select(NovelSeries.id).where(NovelSeries.id == source).with_for_update())


def _serialize_run(r: GenerationRun, include_context: bool = False) -> GenerationRunResponse:
    hidden = {"storyboard_snapshot", "script_requests", "script_system", "script_systems", "sample_panel_images"}
    return GenerationRunResponse(
        id=r.id,
        episode_id=r.episode_id,
        stage=r.stage,
        status=r.status,
        backend=r.backend,
        model=r.model,
        params={
            **{k: v for k, v in r.params.items() if k not in hidden},
            **({"script_request_pages": sorted(map(int, r.params["script_requests"]))}
               if r.params.get("script_requests") else {}),
        } if r.params is not None else None,
        retrieved_context=r.retrieved_context if include_context else None,
        error=r.error,
        commit_message=r.commit_message,
        created_at=r.created_at.isoformat() if r.created_at else None,
        finished_at=r.finished_at.isoformat() if r.finished_at else None,
    )


@router.post("/continue", response_model=ContinueFromEpisodeResponse)
async def continue_from_episode(request: ContinueFromEpisodeRequest, db: AsyncSession = Depends(get_db)):
    ensure_llm_configured()
    base_episode = await episode_service.find_episode(
        db, request.project_id, request.branch_id, request.base_episode_number
    )
    if not base_episode:
        raise HTTPException(status_code=404, detail="Base episode not found")

    candidate_number = Decimal(int(request.base_episode_number) + 1)
    existing = await episode_service.find_episode(db, request.project_id, request.branch_id, candidate_number)
    new_number = (
        await episode_service.get_next_episode_number(db, request.project_id, request.branch_id)
        if existing
        else candidate_number
    )
    new_label = str(int(new_number)) if new_number == int(new_number) else str(new_number)

    new_episode = Episode(
        project_id=request.project_id,
        branch_id=request.branch_id,
        number=new_number,
        label=new_label,
        title=request.title or f"Episode {new_label}",
        source="generated",
        status="draft",
        category="regular",
        parent_episode_id=str(base_episode.id),
    )
    db.add(new_episode)
    await db.commit()
    await db.refresh(new_episode)

    main_cfg = get_active_llm_config("main_llm")
    img_cfg = resolve_role_config("image_gen")
    run = await generation_service.create_generation_run(
        db,
        episode_id=str(new_episode.id),
        stage="continue",
        backend=main_cfg.provider_key,
        model=main_cfg.model,
        params={
            "tone": request.tone,
            "base_episode_number": float(request.base_episode_number),
            "image_backend": request.image_backend or img_cfg.provider_key,
            "image_model": request.image_model or img_cfg.model,
            "image_size": request.image_size,
            "context_profile": request.context_profile or settings.DEFAULT_CONTEXT_PROFILE,
        },
    )
    try:
        task = _dispatch_task(
            "workers.pipelines.continue_pipeline.run_continue",
            str(run.id),
            str(new_episode.id),
            request.branch_id,
            float(request.base_episode_number),
            request.tone,
            request.custom_instructions,
            request.image_backend,
            request.image_model,
            request.image_size,
            request.context_profile,
        )
    except Exception as exc:
        await generation_service.update_generation_run(db, str(run.id), "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"提交 continue 任务失败: {exc}") from exc

    return ContinueFromEpisodeResponse(
        episode_id=str(new_episode.id),
        episode_number=new_number,
        task_id=task.id,
        status="queued",
    )


@router.post("/understand", response_model=UnderstandResponse)
async def trigger_understand(request: UnderstandRequest, db: AsyncSession = Depends(get_db)):
    ensure_llm_configured()
    result = await db.execute(select(Episode).where(Episode.id == request.episode_id).limit(1))
    episode = result.scalar_one_or_none()
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    if await generation_service.has_active_run(db, episode.id, "understand"):
        raise HTTPException(status_code=409, detail="该章节已有正在运行的剧情理解任务")
    vision_cfg = get_active_llm_config("vision_llm")
    eff_conc = max(1, min(8, int(request.concurrency or getattr(vision_cfg, "concurrency", 1) or 1)))
    run = await generation_service.create_generation_run(
        db,
        episode_id=episode.id,
        stage="understand",
        backend=vision_cfg.provider_key,
        model=vision_cfg.model,
        params={
            "concurrency": eff_conc,
            "progress": {"phase": "queued", "label": "已进入队列，等待 Worker 启动", "episode_pct": 0},
        },
    )
    try:
        task = _dispatch_task("workers.tasks.understand.summarize_episode", str(run.id), episode.id, eff_conc)
    except Exception as exc:
        await generation_service.update_generation_run(db, str(run.id), "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"提交 understand 任务失败: {exc}") from exc
    return UnderstandResponse(
        task_id=task.id,
        episode_id=episode.id,
        status="queued",
        concurrency=eff_conc,
    )


@router.post("/understand-batch", response_model=BatchUnderstandResponse)
async def trigger_batch_understand(request: BatchUnderstandRequest, db: AsyncSession = Depends(get_db)):
    """Understand all episodes in a branch strictly in ascending Episode.number order."""
    ensure_llm_configured()
    vision_cfg = get_active_llm_config("vision_llm")
    eff_conc = max(1, min(8, int(request.concurrency or getattr(vision_cfg, "concurrency", 1) or 1)))

    branch_id = request.branch_id
    if not branch_id:
        branch = (
            await db.execute(
                select(Branch).where(Branch.project_id == request.project_id, Branch.is_default.is_(True)).limit(1)
            )
        ).scalar_one_or_none()
        if not branch:
            branch = (
                await db.execute(select(Branch).where(Branch.project_id == request.project_id).limit(1))
            ).scalar_one_or_none()
        if not branch:
            raise HTTPException(status_code=404, detail="Branch not found")
        branch_id = branch.id

    stmt = select(Episode).where(Episode.project_id == request.project_id, Episode.branch_id == branch_id)
    if not request.force:
        stmt = stmt.where(Episode.status == "imported")
    stmt = stmt.order_by(Episode.number.asc())
    episodes = list((await db.execute(stmt)).scalars().all())
    ep_ids = [ep.id for ep in episodes]

    if not ep_ids:
        return BatchUnderstandResponse(
            task_id="",
            project_id=request.project_id,
            branch_id=branch_id,
            episode_ids=[],
            total=0,
            status="empty",
            concurrency=eff_conc,
        )

    try:
        task = _dispatch_task(
            "workers.tasks.understand.understand_branch_sequential",
            request.project_id,
            branch_id,
            ep_ids,
            request.force,
            eff_conc,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"提交批量理解任务失败: {exc}") from exc

    return BatchUnderstandResponse(
        task_id=task.id,
        project_id=request.project_id,
        branch_id=branch_id,
        episode_ids=ep_ids,
        total=len(ep_ids),
        status="queued",
        concurrency=eff_conc,
    )


@router.get("/projects/{project_id}/understand-progress", response_model=UnderstandProgressResponse)
async def get_project_understand_progress(
    project_id: str,
    branch_id: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Return live overall & active-episode understanding progress for a project/branch."""
    from datetime import UTC, datetime

    resolved_branch_id = branch_id
    if not resolved_branch_id:
        branch = (
            await db.execute(
                select(Branch).where(Branch.project_id == project_id, Branch.is_default.is_(True)).limit(1)
            )
        ).scalar_one_or_none()
        if branch:
            resolved_branch_id = branch.id

    ep_stmt = select(Episode).where(Episode.project_id == project_id)
    if resolved_branch_id:
        ep_stmt = ep_stmt.where(Episode.branch_id == resolved_branch_id)
    episodes = list((await db.execute(ep_stmt)).scalars().all())
    ep_by_id = {e.id: e for e in episodes}
    total_episodes = len(episodes)
    understood_count = sum(1 for e in episodes if e.status in ("understood", "published"))
    imported_count = sum(1 for e in episodes if e.status == "imported")

    vision_cfg = get_active_llm_config("vision_llm")
    default_conc = max(1, min(8, int(getattr(vision_cfg, "concurrency", 1) or 1)))

    active_runs: list[GenerationRun] = []
    recent_error: str | None = None
    if ep_by_id:
        active_runs = list(
            (
                await db.execute(
                    select(GenerationRun)
                    .where(
                        GenerationRun.episode_id.in_(list(ep_by_id.keys())),
                        GenerationRun.stage == "understand",
                        GenerationRun.status.in_(["queued", "running"]),
                    )
                    .order_by(GenerationRun.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
        if not active_runs:
            last_failed = (
                await db.execute(
                    select(GenerationRun)
                    .where(
                        GenerationRun.episode_id.in_(list(ep_by_id.keys())),
                        GenerationRun.stage == "understand",
                        GenerationRun.status == "failed",
                    )
                    .order_by(GenerationRun.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if last_failed and last_failed.error:
                recent_error = last_failed.error[:240]

    active_run = active_runs[0] if active_runs else None
    phase: str | None = None
    phase_label: str | None = None
    episode_pct = 0
    batch_index: int | None = None
    batch_completed: int | None = None
    batch_total: int | None = None
    batch_failed = 0
    active_episode_ids: list[str] = [r.episode_id for r in active_runs]
    queued_episode_ids: list[str] = []
    elapsed_sec: int | None = None
    eff_conc = default_conc
    cur_ep_id: str | None = None
    cur_ep_label: str | None = None

    if active_run:
        params = active_run.params or {}
        prog = params.get("progress") or {}
        batch = params.get("batch") or {}
        cur_ep_id = active_run.episode_id
        cur_ep = ep_by_id.get(cur_ep_id)
        cur_ep_label = (cur_ep.label or str(cur_ep.number)) if cur_ep else None
        phase = str(prog.get("phase") or active_run.status)
        phase_label = str(prog.get("label") or ("正在多模态理解..." if active_run.status == "running" else "排队中"))
        episode_pct = max(0, min(100, int(prog.get("episode_pct") or 0)))
        if params.get("concurrency") is not None:
            eff_conc = max(1, min(8, int(params["concurrency"])))
        if batch:
            batch_index = int(batch.get("index") or 1)
            batch_completed = int(batch.get("completed") or 0)
            batch_total = int(batch.get("total") or 0) or None
            batch_failed = int(batch.get("failed") or 0)
            queued_episode_ids = [str(eid) for eid in (batch.get("queued_episode_ids") or []) if eid]
        if active_run.created_at:
            now_utc = datetime.now(UTC).replace(tzinfo=None)
            delta = (now_utc - active_run.created_at).total_seconds()
            if delta < -60:
                delta = (datetime.now() - active_run.created_at).total_seconds()
            elapsed_sec = max(0, int(delta))

    if batch_total and batch_total > 0:
        overall_pct = round(min(100.0, (((batch_completed or 0) + (episode_pct / 100.0)) / batch_total) * 100.0), 1)
    elif total_episodes > 0:
        cur_ep_obj = ep_by_id.get(active_run.episode_id) if active_run else None
        cur_contrib = (episode_pct / 100.0) if (cur_ep_obj and cur_ep_obj.status == "imported") else 0.0
        overall_pct = round(min(100.0, ((understood_count + cur_contrib) / total_episodes) * 100.0), 1)
    else:
        overall_pct = 0.0

    return UnderstandProgressResponse(
        project_id=project_id,
        branch_id=resolved_branch_id,
        active=bool(active_run),
        overall_pct=overall_pct,
        total_episodes=total_episodes,
        understood_count=understood_count,
        imported_count=imported_count,
        active_runs_count=len(active_runs),
        concurrency=eff_conc,
        current_episode_id=cur_ep_id,
        current_episode_label=cur_ep_label,
        phase=phase,
        phase_label=phase_label,
        episode_pct=episode_pct,
        batch_index=batch_index,
        batch_completed=batch_completed,
        batch_total=batch_total,
        batch_failed=batch_failed,
        active_episode_ids=active_episode_ids,
        queued_episode_ids=queued_episode_ids,
        elapsed_sec=elapsed_sec,
        recent_error=recent_error,
    )


@router.post("/script", response_model=ScriptGenerateResponse)
async def trigger_script_generation(request: ScriptGenerateRequest, db: AsyncSession = Depends(get_db)):
    ensure_llm_configured()
    result = await db.execute(select(Episode).where(Episode.id == request.episode_id).limit(1))
    episode = result.scalar_one_or_none()
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    if await generation_service.has_active_run(db, episode.id, "script"):
        raise HTTPException(status_code=409, detail="该章节已有正在运行的分镜生成任务")
    main_cfg = get_active_llm_config("main_llm")
    run = await generation_service.create_generation_run(
        db,
        episode_id=episode.id,
        stage="script",
        backend=main_cfg.provider_key,
        model=main_cfg.model,
        params={
            "tone": request.tone,
            "base_episode_number": float(request.base_episode_number),
            "context_profile": request.context_profile or settings.DEFAULT_CONTEXT_PROFILE,
        },
    )
    try:
        task = _dispatch_task(
            "workers.tasks.script_gen.generate_script",
            str(run.id),
            episode.id,
            request.branch_id,
            float(request.base_episode_number),
            request.tone,
            request.custom_instructions,
            request.context_profile,
        )
    except Exception as exc:
        await generation_service.update_generation_run(db, str(run.id), "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"提交 script 任务失败: {exc}") from exc
    return ScriptGenerateResponse(
        task_id=task.id,
        episode_id=episode.id,
        status="queued",
    )


@router.put("/episodes/{episode_id}/storyboard")
async def update_episode_storyboard(
    episode_id: str,
    request: StoryboardUpdateRequest,
    db: AsyncSession = Depends(get_db),
):
    series_id = await _lock_novel_episode_identity(db, episode_id)
    episode = await db.get(Episode, episode_id, with_for_update=True)
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    if request.expected_memory_id is not None:
        latest = await generation_service.get_latest_storyboard(db, episode_id, for_update=True)
        if latest is None or latest.id != request.expected_memory_id:
            raise HTTPException(409, "分镜已有更新，请刷新预览后再编辑")
    if series_id or episode.continuation_plan_id:
        try:
            asset_ids = board_asset_ids(request.storyboard)
            if episode.continuation_plan_id:
                if not series_id:
                    raise ValueError("关联原著已删除，无法核对分镜出处")
                art = await episode_continuation_art(db, episode)
                art.catalog([{"id": asset_id} for asset_id in asset_ids])
                panels = [panel for page in request.storyboard["pages"] for panel in page["panels"]]
                if not panels or not all(panel.get("source_refs") for panel in panels):
                    raise ValueError("每个续画分格都须保留所选原著段落的引用")
                await art.chapter_order(db, panels)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except (KeyError, TypeError, AttributeError) as exc:
            raise HTTPException(422, "分镜中的资产或原文引用格式无效") from exc
        if asset_ids:
            available = await db.scalars(select(Asset.id).where(Asset.project_id == series_id, Asset.id.in_(asset_ids)))
            if set(available) != asset_ids:
                raise HTTPException(409, "分镜资产已有更新，请刷新预览后再编辑")
    memory = await generation_service.save_storyboard(db, episode_id, request.storyboard)
    title = (request.storyboard.get("title") or "").strip()
    if title:
        episode.title = title[:255]
    if episode.status == "draft":
        episode.status = "scripted"
    await db.commit()
    return {"id": memory.id, "episode_id": episode_id, "storyboard": memory.content}


@router.get("/runs/{run_id}", response_model=GenerationRunResponse)
async def get_generation_run(run_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(GenerationRun).where(GenerationRun.id == run_id).limit(1))
    run = result.scalar_one_or_none()
    if not run:
        raise HTTPException(status_code=404, detail="Generation run not found")
    return _serialize_run(run, include_context=True)


@router.get("/episodes/{episode_id}/runs")
async def list_episode_runs(episode_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(GenerationRun).where(GenerationRun.episode_id == episode_id).order_by(GenerationRun.created_at.desc())
    )
    runs = result.scalars().all()
    return {"items": [_serialize_run(r, include_context=True) for r in runs]}


@router.get("/runs/{run_id}/storyboard-requests/{page_number}")
async def get_storyboard_request(run_id: str, page_number: int, db: AsyncSession = Depends(get_db)):
    run = await db.get(GenerationRun, run_id)
    params = (run.params or {}) if run and run.stage == "novel_adapt" else {}
    messages = params.get("script_requests", {}).get(str(page_number))
    if not messages:
        raise HTTPException(404, "本页没有已记录的分镜请求")
    if isinstance(messages, dict):
        transcript = []
        for stage in ("script", "drawing"):
            if request := messages.get(stage):
                transcript.append({"role": "system", "content": params["script_systems"][request["system_key"]]})
                transcript.extend(request["messages"])
        return {"messages": transcript}
    return {"messages": [{"role": "system", "content": params["script_system"]}, *messages]}


@router.post("/render", response_model=RenderResponse)
async def trigger_render(request: RenderRequest, db: AsyncSession = Depends(get_db)):
    await _lock_novel_episode_identity(db, request.episode_id)
    episode = await db.get(Episode, request.episode_id, with_for_update=True)
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    active = (
        await novel_art_run_active(db, episode.id) if episode.source == "novel"
        else await generation_service.has_active_run(db, episode.id, "render")
    )
    if active:
        raise HTTPException(status_code=409, detail="该章节已有正在运行的生图任务")

    memory = None
    if request.storyboard_memory_id:
        memory = await db.get(EpisodeMemory, request.storyboard_memory_id)
        if not memory or memory.type != "storyboard_json" or memory.episode_id != episode.id:
            raise HTTPException(status_code=400, detail="Invalid storyboard memory ID")
    elif episode.source == "novel":
        memory = await generation_service.get_latest_storyboard(db, episode.id)

    params = {"image_size": request.image_size}
    if memory and episode.source == "novel":
        params["storyboard_snapshot"] = await refresh_render_board(
            db, episode.project_id, memory.content, episode=episode,
        )

    img_cfg = resolve_role_config("image_gen")
    run = await generation_service.create_generation_run(
        db,
        episode_id=episode.id,
        stage="render",
        backend=request.image_backend or img_cfg.provider_key,
        model=request.image_model or img_cfg.model,
        params=params,
    )

    try:
        task = _dispatch_task(
            "workers.tasks.render.render_episode",
            str(run.id),
            episode.id,
            request.image_backend,
            request.image_model,
            request.image_size or "1024x1024",
        )
    except Exception as exc:
        await generation_service.update_generation_run(db, str(run.id), "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"提交 render 任务失败: {exc}") from exc

    return RenderResponse(
        task_id=task.id,
        episode_id=episode.id,
        status="queued",
        panel_count=0,
    )


@router.post("/episodes/{episode_id}/render-sample", response_model=RenderSampleResponse)
async def trigger_render_sample(
    episode_id: str, request: RenderSampleRequest, db: AsyncSession = Depends(get_db),
):
    await _lock_novel_episode_identity(db, episode_id)
    episode = await db.get(Episode, episode_id, with_for_update=True)
    if not episode:
        raise HTTPException(404, "漫画话不存在")
    if episode.source != "novel":
        raise HTTPException(422, "单页试绘需要小说改编分镜")
    if await novel_art_run_active(db, episode_id):
        raise HTTPException(409, "当前漫画话有生成任务正在运行")
    memory = await generation_service.get_latest_storyboard(db, episode_id, for_update=True)
    if not memory or memory.id != request.storyboard_memory_id:
        raise HTTPException(409, "分镜已更新，请重新预览后试绘")
    try:
        snapshot = await refresh_render_board(db, episode.project_id, memory.content, episode=episode)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if "novel_visual_profile" not in snapshot or "novel_assets" not in snapshot:
        raise HTTPException(422, "请先生成小说改编分镜")
    pages = [page for page in numbered_pages(snapshot) if page["page_number"] == request.page_number]
    if len(pages) != 1:
        raise HTTPException(422, "所选试绘页不在当前分镜中")
    run = await generation_service.create_generation_run(
        db, episode_id, stage="render", params={
            "storyboard_memory_id": memory.id, "storyboard_snapshot": {**snapshot, "pages": pages},
            "sample_page_number": request.page_number, "page_count": 1, "pages_completed": 0,
            "image_size": "1024x1024",
        },
    )
    try:
        _dispatch_task("workers.tasks.render.render_episode", run.id, episode_id, None, None, "1024x1024")
    except Exception as exc:
        await generation_service.update_generation_run(db, run.id, "failed", error="任务分发失败")
        raise HTTPException(503, "试绘任务分发失败") from exc
    return RenderSampleResponse(run_id=run.id, episode_id=episode_id, page_number=request.page_number)


@router.post("/episodes/{episode_id}/panels/{panel_id}/rerender", response_model=GeneratedImageResponse)
async def rerender_single_panel(
    episode_id: str,
    panel_id: str,
    request: PanelRerenderRequest,
    db: AsyncSession = Depends(get_db),
):
    """Synchronously re-render a single panel and keep previous renders as selectable candidates."""
    await _lock_novel_episode_identity(db, episode_id)
    episode = await db.get(Episode, episode_id, with_for_update=True)
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    if episode.source == "novel" and await novel_art_run_active(db, episode.id):
        raise HTTPException(409, "当前漫画话有生成任务正在运行")

    storyboard_mem = await generation_service.get_latest_storyboard(db, episode_id)
    storyboard = storyboard_mem.content if storyboard_mem else None
    if storyboard and episode.source == "novel":
        storyboard = await refresh_render_board(db, episode.project_id, storyboard, episode=episode)

    img_cfg = resolve_role_config("image_gen")
    params = {"panel_id": panel_id, "single_panel": True, "image_size": request.image_size or "1024x1024"}
    if episode.source == "novel":
        params["reference_asset_ids"] = request.reference_asset_ids
        if storyboard:
            params["storyboard_snapshot"] = storyboard
    run = await generation_service.create_generation_run(
        db,
        episode_id=episode.id,
        stage="render",
        backend=request.image_backend or img_cfg.provider_key,
        model=request.image_model or img_cfg.model,
        params=params,
        initial_status="running",
    )
    try:
        gen_image = await render_agent.render_single_panel(
            db=db,
            episode=episode,
            storyboard=storyboard,
            run_id=run.id,
            panel_id=panel_id,
            prompt=request.prompt,
            negative_prompt=request.negative_prompt,
            reference_asset_ids=request.reference_asset_ids,
            image_backend_name=request.image_backend,
            image_model=request.image_model,
            image_size=request.image_size or "1024x1024",
        )
        if not gen_image:
            raise HTTPException(status_code=500, detail="Single-panel render failed")
        await generation_service.update_generation_run(
            db, run.id, "succeeded", commit_message=f"Re-rendered panel {panel_id}"
        )
    except HTTPException as exc:
        await generation_service.update_generation_run(db, run.id, "failed", error=str(exc.detail))
        raise
    except Exception as exc:
        await generation_service.update_generation_run(db, run.id, "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"单格重绘失败: {exc}") from exc

    return GeneratedImageResponse(
        id=gen_image.id,
        generation_run_id=gen_image.generation_run_id,
        episode_id=gen_image.episode_id,
        panel_id=gen_image.panel_id,
        image_path=gen_image.image_path,
        meta=gen_image.meta,
        created_at=gen_image.created_at.isoformat() if gen_image.created_at else None,
    )


@router.post("/episodes/{episode_id}/panels/{panel_id}/select/{image_id}", response_model=GeneratedImageResponse)
async def select_panel_candidate(
    episode_id: str,
    panel_id: str,
    image_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Switch the active candidate image for a panel."""
    selected = await generation_service.select_generated_image(db, episode_id, panel_id, image_id)
    if not selected:
        raise HTTPException(status_code=404, detail="Candidate image not found for this panel")
    return GeneratedImageResponse(
        id=selected.id,
        generation_run_id=selected.generation_run_id,
        episode_id=selected.episode_id,
        panel_id=selected.panel_id,
        image_path=selected.image_path,
        meta=selected.meta,
        created_at=selected.created_at.isoformat() if selected.created_at else None,
    )


@router.post("/episodes/{episode_id}/panels/{panel_id}/inpaint", response_model=GeneratedImageResponse)
async def inpaint_single_panel(
    episode_id: str,
    panel_id: str,
    request: PanelInpaintRequest,
    db: AsyncSession = Depends(get_db),
):
    """Run mask-based local inpainting on a panel's current image and save as a new candidate."""
    from app.core.image_backend import get_image_backend

    episode = await db.get(Episode, episode_id, with_for_update=True)
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    if episode.source == "novel" and await novel_art_run_active(db, episode.id):
        raise HTTPException(409, "当前漫画话有生成任务正在运行")

    active_images = await generation_service.get_generated_images(db, episode_id, include_candidates=False)
    current = next((im for im in active_images if im.panel_id == panel_id), None)
    if not current:
        raise HTTPException(status_code=404, detail=f"No rendered image found for panel {panel_id}")

    source_bytes = storage_service.get_object_bytes(settings.MINIO_BUCKET, current.image_path)
    if not source_bytes:
        raise HTTPException(status_code=404, detail="Original panel image missing from storage")

    raw_b64 = request.mask_base64.split(",", 1)[-1]
    try:
        mask_bytes = base64.b64decode(raw_b64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid mask_base64: {exc}") from exc

    img_cfg = resolve_role_config("image_gen")
    run = await generation_service.create_generation_run(
        db,
        episode_id=episode.id,
        stage="render",
        backend=request.image_backend or img_cfg.provider_key,
        model=request.image_model or img_cfg.model,
        params={"panel_id": panel_id, "inpaint": True},
    )
    await generation_service.update_generation_run(db, run.id, "running")
    try:
        from app.core.telemetry import usage_context

        backend = get_image_backend(backend_name=request.image_backend, model=request.image_model)
        with usage_context(
            project_id=episode.project_id,
            episode_id=episode.id,
            generation_run_id=run.id,
            operation="image_inpaint",
            panel_id=panel_id,
        ):
            result = await backend.inpaint(source_bytes, mask_bytes, request.prompt)
        object_key = storage_service.generate_object_key(f"generated/{episode.id}", f"{panel_id}_inpaint.png")
        storage_service.upload_file(settings.MINIO_BUCKET, object_key, result.image_data, content_type="image/png")
        page_meta = {"page_art_path", "page_box", "art_box", "page_number", "page_signature", "submitted_prompt"}
        gen_image = await generation_service.save_generated_image(
            db,
            generation_run_id=run.id,
            episode_id=episode.id,
            panel_id=panel_id,
            image_path=object_key,
            meta={
                **{k: v for k, v in (current.meta or {}).items() if k not in page_meta},
                **result.meta,
                "inpaint_prompt": request.prompt,
                "rendered_by": "inpaint",
            },
            keep_history=True,
        )
        await generation_service.update_generation_run(db, run.id, "succeeded", commit_message=f"Inpainted {panel_id}")
    except Exception as exc:
        await generation_service.update_generation_run(db, run.id, "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"局部重绘失败: {exc}") from exc

    return GeneratedImageResponse(
        id=gen_image.id,
        generation_run_id=gen_image.generation_run_id,
        episode_id=gen_image.episode_id,
        panel_id=gen_image.panel_id,
        image_path=gen_image.image_path,
        meta=gen_image.meta,
        created_at=gen_image.created_at.isoformat() if gen_image.created_at else None,
    )


@router.post("/layout", response_model=LayoutResponse)
async def trigger_layout(request: LayoutRequest, db: AsyncSession = Depends(get_db)):
    episode = await db.get(Episode, request.episode_id, with_for_update=True)
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")
    active = (
        await novel_art_run_active(db, episode.id) if episode.source == "novel"
        else await generation_service.has_active_run(db, episode.id, "layout")
    )
    if active:
        raise HTTPException(status_code=409, detail="该章节已有正在运行的排版任务")

    run = await generation_service.create_generation_run(
        db,
        episode_id=episode.id,
        stage="layout",
        params={"writing_mode": request.writing_mode, "sync": request.sync},
    )

    if request.sync:
        from app.services.episode_layout import run_layout

        try:
            pages = await run_layout(
                db=db,
                self_task=None,
                run_id=str(run.id),
                episode_id=episode.id,
                template_override=request.template_override,
                trigger_writeback=False,
                writing_mode=request.writing_mode,
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"同步排版失败: {exc}") from exc
        return LayoutResponse(
            task_id=str(run.id),
            episode_id=episode.id,
            status="succeeded",
            page_count=len(pages),
            pages=pages,
        )

    try:
        task = _dispatch_task(
            "workers.tasks.layout.layout_episode",
            str(run.id),
            episode.id,
            request.template_override,
            True,
            request.writing_mode,
        )
    except Exception as exc:
        await generation_service.update_generation_run(db, str(run.id), "failed", error=str(exc))
        raise HTTPException(status_code=500, detail=f"提交 layout 任务失败: {exc}") from exc

    return LayoutResponse(
        task_id=task.id,
        episode_id=episode.id,
        status="queued",
        page_count=0,
    )


@router.get("/episodes/{episode_id}/images")
async def list_generated_images(
    episode_id: str,
    include_candidates: bool = Query(default=False),
    db: AsyncSession = Depends(get_db),
):
    images = await generation_service.get_generated_images(db, episode_id, include_candidates=include_candidates)
    return {
        "items": [
            GeneratedImageResponse(
                id=img.id,
                generation_run_id=img.generation_run_id,
                episode_id=img.episode_id,
                panel_id=img.panel_id,
                image_path=img.image_path,
                meta=img.meta,
                created_at=img.created_at.isoformat() if img.created_at else None,
            )
            for img in images
        ]
    }


@router.get("/episodes/{episode_id}/layout")
async def get_episode_layout(episode_id: str, db: AsyncSession = Depends(get_db)):
    layout = await generation_service.get_layout_result(db, episode_id)
    if not layout:
        return {"pages": []}
    return {"pages": layout.content.get("pages", [])}


def _build_cbz_bytes(
    page_blobs: list[tuple[int, bytes]],
    title: str,
    number: str,
    series: str = "MangaForge",
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, (page_no, raw) in enumerate(page_blobs, start=1):
            zf.writestr(f"{idx:03d}_p{page_no:02d}.png", raw)
        comic_info = (
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<ComicInfo>\n"
            f"  <Series>{xml_escape(series)}</Series>\n"
            f"  <Title>{xml_escape(title)}</Title>\n"
            f"  <Number>{xml_escape(number)}</Number>\n"
            f"  <PageCount>{len(page_blobs)}</PageCount>\n"
            "  <Manga>YesAndRightToLeft</Manga>\n"
            "  <Notes>Generated by MangaForge</Notes>\n"
            "</ComicInfo>\n"
        )
        zf.writestr("ComicInfo.xml", comic_info.encode("utf-8"))
    return buf.getvalue()


def _build_webtoon_bytes(images: list) -> bytes:
    from PIL import Image

    target_w = max(im.width for im in images)
    gap = 28
    resized = []
    for im in images:
        if im.width != target_w:
            new_h = max(1, int(im.height * (target_w / im.width)))
            resized.append(im.resize((target_w, new_h), Image.Resampling.LANCZOS))
        else:
            resized.append(im)
    total_h = sum(im.height for im in resized) + gap * (len(resized) + 1)
    strip = Image.new("RGB", (target_w, total_h), color=(255, 255, 255))
    y = gap
    for im in resized:
        strip.paste(im, (0, y))
        y += im.height + gap
    buf = io.BytesIO()
    strip.save(buf, format="PNG")
    return buf.getvalue()


@router.get("/episodes/{episode_id}/export")
async def export_episode(episode_id: str, format: str = "pdf", db: AsyncSession = Depends(get_db)):
    """Export an episode's composed final pages as PDF, CBZ (ComicInfo.xml), or stitched Webtoon PNG."""
    fmt = format.lower()
    if fmt not in ("pdf", "cbz", "webtoon"):
        raise HTTPException(status_code=400, detail="Supported formats: pdf, cbz, webtoon")

    episode = await episode_service.get_episode(db, episode_id)
    if not episode:
        raise HTTPException(status_code=404, detail="Episode not found")

    layout = await generation_service.get_layout_result(db, episode_id)
    if not layout or not layout.content.get("pages"):
        raise HTTPException(status_code=404, detail="No composed pages yet — run layout first")

    from PIL import Image

    pages = sorted(layout.content.get("pages", []), key=lambda p: p.get("page_number", 0))
    page_blobs: list[tuple[int, bytes]] = []
    images: list[Image.Image] = []
    for page in pages:
        data = storage_service.get_object_bytes(settings.MINIO_BUCKET, page.get("image_path", ""))
        if data is None:
            continue
        page_blobs.append((int(page.get("page_number", len(page_blobs) + 1)), data))
        images.append(Image.open(io.BytesIO(data)).convert("RGB"))
    if not images:
        raise HTTPException(status_code=404, detail="Composed page images missing from object storage")

    label = episode.label or str(episode.number)
    basename = f"episode_{label}"
    title = episode.title or f"Episode {label}"
    if episode.continuation_plan_id:
        basename += "_ai_continuation"
        title = f"{title} · 原著续画（AI）"
    if fmt == "cbz":
        cbz_bytes = _build_cbz_bytes(
            page_blobs,
            title=title,
            number=str(label),
        )
        return Response(
            content=cbz_bytes,
            media_type="application/vnd.comicbook+zip",
            headers={"Content-Disposition": f'attachment; filename="{basename}.cbz"'},
        )

    if fmt == "webtoon":
        webtoon_bytes = _build_webtoon_bytes(images)
        return Response(
            content=webtoon_bytes,
            media_type="image/png",
            headers={"Content-Disposition": f'attachment; filename="{basename}_webtoon.png"'},
        )

    buf = io.BytesIO()
    metadata = {"title": title} if episode.continuation_plan_id else {}
    images[0].save(buf, format="PDF", save_all=True, append_images=images[1:], **metadata)
    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{basename}.pdf"'},
    )
