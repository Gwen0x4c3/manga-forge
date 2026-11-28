from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime

from sqlalchemy import delete, select

from workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(bind=True, name="workers.tasks.layout.layout_episode")
def layout_episode(
    self,
    run_id: str,
    episode_id: str,
    template_override: dict | None = None,
    trigger_writeback: bool = True,
    writing_mode: str = "horizontal",
):
    asyncio.run(
        _layout_episode(
            self,
            run_id,
            episode_id,
            template_override,
            trigger_writeback=trigger_writeback,
            writing_mode=writing_mode,
        )
    )


async def _layout_episode_with_db(
    db,
    self_task,
    run_id: str,
    episode_id: str,
    template_override: dict | None,
    trigger_writeback: bool = True,
    writing_mode: str = "horizontal",
) -> list[dict]:
    from app.models.episode import Episode
    from app.models.episode_memory import EpisodeMemory
    from app.models.generation_run import GenerationRun
    from app.services import generation_service
    from app.services.episode_layout import compose_episode_pages

    result = await db.execute(select(GenerationRun).where(GenerationRun.id == run_id).limit(1))
    run = result.scalar_one_or_none()
    if run:
        run.status = "running"
        await db.commit()

    try:
        result = await db.execute(select(Episode).where(Episode.id == episode_id).limit(1))
        episode = result.scalar_one_or_none()
        if not episode:
            raise ValueError(f"Episode {episode_id} not found")
        project_id = episode.project_id

        result = await db.execute(
            select(EpisodeMemory)
            .where(EpisodeMemory.episode_id == episode_id, EpisodeMemory.type == "storyboard_json")
            .order_by(EpisodeMemory.created_at.desc())
            .limit(1)
        )
        storyboard_memory = result.scalar_one_or_none()
        if not storyboard_memory:
            raise ValueError(f"No storyboard found for episode {episode_id}")

        storyboard = storyboard_memory.content

        generated_images = await generation_service.get_generated_images(db, episode_id)
        image_map: dict[str, str] = {gi.panel_id: gi.image_path for gi in generated_images if gi.panel_id}

        composed_pages_data = await asyncio.to_thread(
            compose_episode_pages, episode_id, episode.source, storyboard, image_map, template_override, writing_mode,
        )

        await db.execute(
            delete(EpisodeMemory).where(
                EpisodeMemory.episode_id == episode_id,
                EpisodeMemory.type == "layout_result",
            )
        )
        layout_memory = EpisodeMemory(
            id=str(uuid.uuid4()),
            episode_id=episode_id,
            type="layout_result",
            content={"pages": composed_pages_data},
        )
        db.add(layout_memory)
        await db.commit()

        await generation_service.update_episode_status(db, episode_id, "published")

        if run:
            run.status = "succeeded"
            run.finished_at = datetime.now()
            await db.commit()

        if self_task:
            self_task.update_state(
                state="SUCCESS",
                meta={"episode_id": episode_id, "run_id": run_id, "page_count": len(composed_pages_data)},
            )

        # Trigger standalone writeback ONLY when requested AND episode has not been understood yet
        if trigger_writeback:
            has_summary = (
                await db.execute(
                    select(EpisodeMemory.id)
                    .where(EpisodeMemory.episode_id == episode_id, EpisodeMemory.type == "summary")
                    .limit(1)
                )
            ).scalar_one_or_none()
            if not has_summary:
                try:
                    from workers.pipelines.writeback_pipeline import run_writeback

                    run_writeback.delay(episode_id=episode_id, project_id=project_id)
                except Exception:
                    logger.debug("Celery broker unavailable for async writeback dispatch", exc_info=True)

        return composed_pages_data

    except Exception as e:
        logger.exception("Episode layout failed")
        if run:
            run.status = "failed"
            run.error = str(e)
            run.finished_at = datetime.now()
            await db.commit()
        raise


async def _layout_episode(
    self,
    run_id: str,
    episode_id: str,
    template_override: dict | None,
    trigger_writeback: bool = True,
    writing_mode: str = "horizontal",
):
    from app.database import worker_session

    async with worker_session() as db:
        await _layout_episode_with_db(
            db,
            self,
            run_id,
            episode_id,
            template_override,
            trigger_writeback=trigger_writeback,
            writing_mode=writing_mode,
        )
