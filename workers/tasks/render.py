from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime

from sqlalchemy import func, select

from workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(
    bind=True,
    name="workers.tasks.render.render_panel",
    max_retries=3,
    default_retry_delay=30,
)
def render_panel(
    self,
    run_id: str,
    episode_id: str,
    panel_data: dict,
    image_backend_name: str | None = None,
    image_model: str | None = None,
    image_size: str = "1024x1024",
):
    try:
        return asyncio.run(
            _render_panel(self, run_id, episode_id, panel_data, image_backend_name, image_model, image_size)
        )
    except Exception as exc:
        logger.exception("Panel render failed, retrying...")
        raise self.retry(exc=exc)


@celery_app.task(bind=True, name="workers.tasks.render.render_episode")
def render_episode(
    self,
    run_id: str,
    episode_id: str,
    image_backend_name: str | None = None,
    image_model: str | None = None,
    image_size: str = "1024x1024",
):
    asyncio.run(_render_episode(self, run_id, episode_id, image_backend_name, image_model, image_size))


async def _render_panel(
    self,
    run_id: str,
    episode_id: str,
    panel_data: dict,
    image_backend_name: str | None,
    image_model: str | None,
    image_size: str,
):
    from app.config import settings
    from app.core.image_backend import get_image_backend
    from app.database import worker_session
    from app.models.generated_image import GeneratedImage
    from app.services import storage_service

    backend = get_image_backend(backend_name=image_backend_name, model=image_model)

    prompt = panel_data.get("prompt", "")
    negative_prompt = panel_data.get("negative_prompt")
    size_parts = (image_size or "1024x1024").split("x")
    size = (int(size_parts[0]), int(size_parts[1]))

    from app.core.telemetry import usage_context

    with usage_context(
        episode_id=episode_id,
        generation_run_id=run_id,
        operation="image_generate",
        panel_id=panel_data.get("panel_id"),
    ):
        result = await backend.generate(
            prompt=prompt,
            negative_prompt=negative_prompt,
            size=size,
        )

    object_key = storage_service.generate_object_key(
        f"generated/{episode_id}",
        f"{panel_data.get('panel_id', 'panel')}.png",
    )
    storage_service.upload_file(
        settings.MINIO_BUCKET,
        object_key,
        result.image_data,
        content_type="image/png",
    )

    async with worker_session() as db:
        gen_image = GeneratedImage(
            id=str(uuid.uuid4()),
            generation_run_id=run_id,
            episode_id=episode_id,
            panel_id=panel_data.get("panel_id"),
            image_path=object_key,
            meta={
                "model": result.meta.get("model", ""),
                "size": image_size,
                "prompt": prompt,
                "seed": result.seed,
            },
        )
        db.add(gen_image)
        await db.commit()

    return {
        "episode_id": episode_id,
        "panel_id": panel_data.get("panel_id"),
        "image_path": object_key,
        "status": "completed",
    }


async def _render_episode_with_db(
    db,
    self_task,
    run_id: str,
    episode_id: str,
    image_backend_name: str | None,
    image_model: str | None,
    image_size: str,
    *,
    storyboard: dict | None = None,
) -> dict:
    from app.models.episode import Episode
    from app.models.generation_run import GenerationRun
    from app.services import generation_service, render_agent

    result = await db.execute(
        select(GenerationRun).where(GenerationRun.id == run_id)
        .with_for_update().execution_options(populate_existing=True)
    )
    run = result.scalar_one_or_none()
    sample_page_number = (run.params or {}).get("sample_page_number") if run else None
    if sample_page_number and (run.params or {}).get("sample_page_image_path"):
        if run.status != "succeeded":
            run.status = "succeeded"
            run.error = None
            run.finished_at = datetime.now()
            await db.commit()
        return {}
    if run:
        run.status = "running"
        await db.commit()

    try:
        if storyboard is None and run:
            storyboard = (run.params or {}).get("storyboard_snapshot")
        if storyboard is None:
            storyboard_memory = await generation_service.get_latest_storyboard(db, episode_id)
            if storyboard_memory is None:
                raise ValueError(f"No storyboard found for episode {episode_id}")
            storyboard = storyboard_memory.content
        if sample_page_number:
            from app.services.novel_render import numbered_pages

            page, = [page for page in numbered_pages(storyboard) if page["page_number"] == sample_page_number]
            storyboard = {**storyboard, "pages": [page]}
        # Writing the script in this session expires the computed source/plan links.
        episode = await db.get(Episode, episode_id, populate_existing=True)
        if not episode:
            raise ValueError(f"Episode {episode_id} not found")

        agent_result = await render_agent.run_render_agent(
            db,
            episode,
            storyboard,
            run_id,
            image_backend_name,
            image_model,
            image_size or "1024x1024",
        )

        total = agent_result["total"]
        completed = len(agent_result["rendered"])
        if self_task:
            self_task.update_state(
                state="RUNNING",
                meta={"episode_id": episode_id, "progress": 100, "completed": completed, "total": total},
            )

        if run:
            run.params = {
                **(run.params or {}),
                "render_agent": {
                    "agent_rendered": len(agent_result["agent_rendered"]),
                    "fallback_rendered": len(agent_result["fallback_rendered"]),
                    "tools_used": len(agent_result["trace"]),
                    "page_image_requests": agent_result.get("page_image_requests"),
                    "adopted_sample_pages": agent_result.get("adopted_sample_pages", 0),
                },
            }

        if not sample_page_number and (
            episode.status != "published" or agent_result.get("page_image_requests") != 0
            or agent_result.get("adopted_sample_pages")
        ):
            await generation_service.update_episode_status(db, episode_id, "rendered")

        if run:
            run.status = "succeeded"
            run.finished_at = datetime.now()
            await db.commit()

        if self_task:
            self_task.update_state(
                state="SUCCESS",
                meta={
                    "episode_id": episode_id,
                    "run_id": run_id,
                    "completed": completed,
                    "total": total,
                    "agent_rendered": len(agent_result["agent_rendered"]),
                    "fallback_rendered": len(agent_result["fallback_rendered"]),
                },
            )
        return agent_result

    except Exception as e:
        logger.exception("Episode rendering failed")
        if run:
            run.status = "failed"
            run.error = str(e)
            run.finished_at = datetime.now()
            await db.commit()
        raise


async def _render_episode(
    self,
    run_id: str,
    episode_id: str,
    image_backend_name: str | None,
    image_model: str | None,
    image_size: str,
):
    from app.database import worker_session
    from app.models.generation_run import GenerationRun

    async with worker_session() as db:
        args = (db, self, run_id, episode_id, image_backend_name, image_model, image_size)
        if db.bind.dialect.name == "mysql" and await db.scalar(select(
            GenerationRun.params["sample_page_number"].as_integer(),
        ).where(GenerationRun.id == run_id)):
            # A late-ack task may be redelivered before a long trial render finishes.
            lock_name = f"sample:{run_id}"
            async with db.bind.connect() as connection:
                if not await connection.scalar(select(func.get_lock(lock_name, 0))):
                    return
                try:
                    await _render_episode_with_db(*args)
                finally:
                    await connection.execute(select(func.release_lock(lock_name)))
        else:
            await _render_episode_with_db(*args)
