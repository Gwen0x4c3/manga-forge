import asyncio
from collections.abc import Callable
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import and_, or_, select

from workers.celery_app import celery_app


class EarlierChapterBusyError(RuntimeError):
    pass


class ChapterModelError(RuntimeError):
    pass


async def understand_in_order(
    series_id: str, chapter_ids: list[str], progress: Callable[[dict], None]
) -> dict:
    from app.database import worker_session
    from app.models.novel import NovelChapter, NovelVolume
    from app.services.novel_understanding import understand_chapter

    count = len(chapter_ids)
    for index, chapter_id in enumerate(chapter_ids):
        async with worker_session() as db:
            target = (await db.execute(
                select(NovelChapter.number, NovelVolume.id, NovelVolume.number)
                .join(NovelVolume, NovelChapter.volume_id == NovelVolume.id)
                .where(NovelChapter.id == chapter_id, NovelVolume.series_id == series_id)
            )).one_or_none()
            if target is None:
                raise RuntimeError("无法读取任务中的原文章节")
            chapter_number, volume_id, volume_number = target

            running_prior = await db.scalar(
                select(NovelChapter.id)
                .join(NovelVolume)
                .where(
                    NovelVolume.series_id == series_id,
                    NovelChapter.analysis_status == "running",
                    NovelChapter.analysis_lease_until > datetime.now(UTC).replace(tzinfo=None),
                    or_(
                        NovelVolume.number < volume_number,
                        and_(NovelVolume.number == volume_number, NovelChapter.number < chapter_number),
                    ),
                )
                .limit(1)
            )
            if running_prior:
                raise EarlierChapterBusyError(running_prior)
            progress({
                "chapter_count": count, "completed_count": index,
                "chapter_id": chapter_id, "volume_id": volume_id,
            })

            try:
                await understand_chapter(db, chapter_id)
            except HTTPException as exc:
                if exc.status_code == 409:
                    raise EarlierChapterBusyError(chapter_id) from exc
                if exc.status_code == 502:
                    raise ChapterModelError(chapter_id) from exc
                raise RuntimeError("批量理解未完成，请检查章节状态后重试") from exc
    return {"chapter_count": count, "completed_count": count}


@celery_app.task(
    bind=True,
    name="workers.tasks.novel_source.understand_series",
    reject_on_worker_lost=True,
    max_retries=120,
)
def understand_series(self, series_id: str, chapter_ids: list[str], retried_chapter_id: str | None = None):
    try:
        return asyncio.run(understand_in_order(
            series_id, chapter_ids, lambda state: self.update_state(state="PROGRESS", meta=state),
        ))
    except EarlierChapterBusyError as exc:
        raise self.retry(exc=exc, countdown=15)
    except ChapterModelError as exc:
        chapter_id = str(exc)
        if chapter_id == retried_chapter_id:
            raise
        raise self.retry(exc=exc, countdown=15, args=[series_id, chapter_ids, chapter_id])
