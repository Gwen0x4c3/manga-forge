import asyncio

from sqlalchemy import func, select

from workers.celery_app import celery_app


@celery_app.task(
    name="workers.tasks.novel_adaptation.produce_episode", reject_on_worker_lost=True
)
def produce_episode(run_id):
    from app.database import worker_session

    async def run():
        async with worker_session() as db:
            if db.bind.dialect.name != "mysql":
                return await produce_with_db(db, run_id)
            # Redis can redeliver a long image job before its first worker has finished.
            # A connection-scoped lock survives intermediate commits and releases on worker exit.
            name = f"novel:{run_id}"
            async with db.bind.connect() as connection:
                if not await connection.scalar(select(func.get_lock(name, 0))):
                    return
                try:
                    return await produce_with_db(db, run_id)
                finally:
                    await connection.execute(select(func.release_lock(name)))

    return asyncio.run(run())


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
        return child
    return await generation_service.create_generation_run(
        db, parent.episode_id, stage=stage, params={"novel_parent_run_id": parent.id}
    )


async def produce_with_db(db, run_id):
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
        continuation = await episode_continuation_art(db, episode)
        if continuation:
            plan, spec = continuation.plan, continuation.spec
        else:
            plan = (await db.get(NovelAdaptation, run.params["plan_id"])).payload
            spec = plan["episodes"][run.params["index"]]
        plan = {**plan, "visual_profile": spec.get("storyboard_visual_profile", plan["visual_profile"])}
        language = VisualProfile.model_validate(plan.get("visual_profile") or {}).output_language
        storyboard = run.params.get("storyboard_snapshot")
        if storyboard is None:
            if not continuation:
                plan = {**plan, "assets": await refresh_visual_details(db, episode.project_id, plan["assets"])}
            storyboard = await build_storyboard(db, episode, run, spec, plan, language)
            if run.params["render"]:
                run.params = {**run.params, "storyboard_snapshot": storyboard}
                await db.commit()
        if run.params["render"]:
            run.params = {**run.params, "phase": "render"}
            render = await stage_run(db, run, "render")
            if render.status != "succeeded":
                await _render_episode_with_db(
                    db, None, render.id, episode.id, None, None, "1024x1024", storyboard=storyboard
                )
            run.params = {**run.params, "phase": "layout"}
            layout = await stage_run(db, run, "layout")
            if layout.status != "succeeded":
                await _layout_episode_with_db(
                    db, None, layout.id, episode.id, None, trigger_writeback=False, storyboard=storyboard
                )
        await generation_service.update_generation_run(db, run_id, "succeeded")
    except Exception as exc:
        await db.rollback()
        await generation_service.update_generation_run(
            db, run_id, "failed", error=str(exc)[:1000]
        )
        raise
