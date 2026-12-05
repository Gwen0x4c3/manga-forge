import asyncio
from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import func, select

from workers.celery_app import celery_app


class SourceBusyError(RuntimeError):
    pass


@celery_app.task(
    name="workers.tasks.novel_adaptation.produce_episode", bind=True, reject_on_worker_lost=True, max_retries=120,
)
def produce_episode(self, run_id):
    from app.database import worker_session

    async def run():
        async with worker_session() as db:
            if db.bind.dialect.name != "mysql":
                return await produce_with_db(db, run_id, retry_busy=self.request.retries < self.max_retries)
            # Redis can redeliver a long image job before its first worker has finished.
            # A connection-scoped lock survives intermediate commits and releases on worker exit.
            name = f"novel:{run_id}"
            async with db.bind.connect() as connection:
                if not await connection.scalar(select(func.get_lock(name, 0))):
                    return
                try:
                    return await produce_with_db(db, run_id, retry_busy=self.request.retries < self.max_retries)
                finally:
                    await connection.execute(select(func.release_lock(name)))

    try:
        return asyncio.run(run())
    except SourceBusyError as exc:
        raise self.retry(exc=exc, countdown=15)


async def stage_run(db, parent, stage):
    from app.models.generation_run import GenerationRun
    from app.services import generation_service

    child = await db.scalar(
        select(GenerationRun).where(
            GenerationRun.episode_id == parent.episode_id,
            GenerationRun.stage == stage,
            GenerationRun.params["novel_parent_run_id"].as_string() == parent.id,
        )
    )
    if child:
        if child.status == "failed":
            child.status, child.error, child.finished_at = "queued", None, None
            await db.commit()
        return child
    params = {"novel_parent_run_id": parent.id}
    if stage == "render" and parent.params.get("automatic"):
        params["auto_redraw_limit"] = parent.params["auto_redraw_limit"]
    return await generation_service.create_generation_run(db, parent.episode_id, stage=stage, params=params)


async def prepare_source(db, run, row):
    from app.models.episode import Episode
    from app.models.novel_adaptation import NovelAdaptation
    from app.services.continuation_art import freeze_continuation_art
    from app.services.novel_adaptation import fingerprint, load_source, plan_key, populate_assets, source_assets
    from app.services.novel_understanding import understand_chapter

    initial = row.payload
    series_id = initial.get("source_series_id") or row.project_id
    for i, chapter_id in enumerate(initial["chapter_ids"]):
        run.params = {**run.params, "phase": "source", "source_completed": i,
                      "source_total": len(initial["chapter_ids"])}
        await db.commit()
        try:
            await understand_chapter(db, chapter_id)
        except HTTPException as exc:
            if exc.status_code == 409:
                raise SourceBusyError("正在等待同一章节的理解任务") from exc
            raise
    row = await db.get(NovelAdaptation, row.id, with_for_update=True, populate_existing=True)
    if not row.payload.get("prepare_source"):
        return
    plan = deepcopy(row.payload)
    chapters, paragraphs = await load_source(db, series_id, plan["chapter_ids"])
    by_number = {(p.chapter_id, p.number): p for p in paragraphs}
    selected = []
    for part in plan["episodes"]:
        keys = [(r["chapter_id"], n) for r in part["sources"] for n in range(r["start"], r["end"] + 1)]
        passage = [by_number[key] for key in keys if key in by_number]
        if fingerprint([p.text for p in passage]) != part["source_digest"]:
            raise ValueError("所选正文已修订，请从新版原文生成")
        selected.extend(passage)
        positions = set(keys)
        scenes = [s for c in chapters for s in (c.analysis or {}).get("scenes", []) if s.get("paragraph_numbers")
                  and all((c.id, n) in positions for n in s["paragraph_numbers"])]
        if scenes:
            part["title"] = (scenes[0].get("title") or part["title"])[:255]
            part["synopsis"] = (" ".join(s.get("summary", "") for s in scenes).strip() or part["synopsis"])[:4000]
            if part.get("reserved_id") and (episode := await db.get(Episode, part["reserved_id"])):
                episode.title = part["title"]
    plan["assets"] = source_assets(chapters)
    await populate_assets(db, series_id, plan, selected, only_selected=True)
    if link := plan.get("continuation"):
        frozen = await freeze_continuation_art(db, row.project_id, plan)
        # Keep the source cut, official pages and handoff selected at submission.
        plan.update(assets=frozen["assets"],
                    continuation={**link, "asset_references": frozen["continuation"]["asset_references"]})
    plan.pop("prepare_source")
    plan["plan_key"] = plan_key(plan)
    row.payload = plan
    run.params = {**run.params, "phase": "storyboard", "source_completed": len(chapters)}
    await db.commit()


async def produce_with_db(db, run_id, *, retry_busy=False):
    from app.core.llm import get_active_model
    from app.models.episode import Episode
    from app.models.generation_run import GenerationRun
    from app.models.novel_adaptation import NovelAdaptation
    from app.schemas.novel_adaptation import VisualProfile
    from app.services import generation_service
    from app.services.continuation_art import episode_continuation_art
    from app.services.novel_asset_details import refresh_visual_details
    from app.services.novel_storyboard import build_storyboard

    from workers.tasks.layout import _layout_episode_with_db
    from workers.tasks.render import _render_episode_with_db

    run = await db.scalar(
        select(GenerationRun).where(GenerationRun.id == run_id).with_for_update()
    )
    if not run or run.status in ("succeeded", "failed"):
        return
    try:
        run.status = "running"
        run.model = get_active_model("main_llm")
        await db.commit()
        episode = await db.get(Episode, run.episode_id)
        row = await db.get(NovelAdaptation, run.params["plan_id"])
        if row.payload.get("prepare_source"):
            await prepare_source(db, run, row)
        continuation = await episode_continuation_art(db, episode)
        if continuation:
            plan, spec = continuation.plan, continuation.spec
        else:
            plan = row.payload
            spec = plan["episodes"][run.params["index"]]
        plan = {**plan, "visual_profile": spec.get("storyboard_visual_profile", plan["visual_profile"])}
        language = VisualProfile.model_validate(plan.get("visual_profile") or {}).output_language
        storyboard = run.params.get("storyboard_snapshot")
        if storyboard is None:
            if not continuation:
                plan = {**plan, "assets": await refresh_visual_details(db, episode.project_id, plan["assets"])}
            storyboard = await build_storyboard(db, episode, run, spec, plan, language)
        if run.params["render"]:
            profile = storyboard.get("novel_visual_profile") or {}
            if "auto_image_backend" in run.params and profile.get("image_backend") != run.params["auto_image_backend"]:
                # A user may explicitly change the book's image provider before resuming a failed job.
                storyboard = {**storyboard, "novel_visual_profile": {
                    **profile, "image_backend": run.params["auto_image_backend"],
                }}
            if run.params.get("storyboard_snapshot") != storyboard:
                run.params = {**run.params, "storyboard_snapshot": storyboard}
            run.params = {**run.params, "phase": "render"}
            await db.commit()
            render = await stage_run(db, run, "render")
            if render.status != "succeeded":
                await _render_episode_with_db(
                    db, None, render.id, episode.id, None, None, "1024x1024", storyboard=storyboard
                )
            if run.params.get("automatic"):
                run.params = {**run.params, "proof_results": render.params.get("proof_results", {}),
                              "auto_redraws_used": render.params.get("auto_redraws_used", 0)}
            run.params = {**run.params, "phase": "layout"}
            await db.commit()
            layout = await stage_run(db, run, "layout")
            if layout.status != "succeeded":
                await _layout_episode_with_db(
                    db, None, layout.id, episode.id, None, trigger_writeback=False, storyboard=storyboard
                )
        await generation_service.update_generation_run(db, run_id, "succeeded")
    except Exception as exc:
        await db.rollback()
        if isinstance(exc, SourceBusyError) and retry_busy:
            await generation_service.update_generation_run(db, run_id, "queued")
            raise
        await generation_service.update_generation_run(
            db, run_id, "failed", error=str(exc)[:1000]
        )
        raise
