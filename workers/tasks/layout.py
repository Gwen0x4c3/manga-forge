from __future__ import annotations

import asyncio

from app.services.episode_layout import run_layout as _layout_episode_with_db

from workers.celery_app import celery_app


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
