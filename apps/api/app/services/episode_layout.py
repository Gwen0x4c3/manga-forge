"""Compose final pages from existing panel art and storyboard lettering."""

from __future__ import annotations

import asyncio
import io
import logging
import uuid
from datetime import datetime

from PIL import Image, ImageDraw
from sqlalchemy import delete, select

from app.config import settings
from app.core.image_references import png_bytes
from app.core.layout_engine import LayoutEngine, PanelImage
from app.models.generated_image import GeneratedImage
from app.services import storage_service

logger = logging.getLogger(__name__)


def selected_art_map(images) -> dict[str, str | GeneratedImage]:
    return {
        image.panel_id: image if (getattr(image, "meta", None) or {}).get("page_art_path") else image.image_path
        for image in images if image.panel_id
    }


def _matching_page_art(engine, panels, image_map, layout, direction):
    page_path = None
    art_boxes = []
    replacements = []
    for panel, box in zip(panels, engine.panel_boxes(layout, len(panels), direction), strict=True):
        pid = panel["panel_id"]
        entry = image_map.get(pid)
        meta = getattr(entry, "meta", None) or {}
        path = meta.get("page_art_path")
        planned = engine.relative_box(pid, box)
        if layout == "3_reveal" and len(panels) == 3 and isinstance(entry, str):
            replacements.append((entry, planned))
            art_boxes.append(planned)
            continue
        if not path or (page_path and path != page_path) or meta.get("page_box") != planned:
            return None, []
        art_boxes.append(meta.get("art_box") or meta["page_box"])
        page_path = path
    data = storage_service.get_object_bytes(settings.MINIO_BUCKET, page_path) if page_path else None
    if data and replacements:
        # Keep the continuous artwork behind the edited inset and its border.
        with Image.open(io.BytesIO(data)) as source:
            canvas = source.convert("RGB")
        for path, box in replacements:
            crop = storage_service.get_object_bytes(settings.MINIO_BUCKET, path)
            if not crop:
                return None, []
            x = round(box["x_pct"] * canvas.width)
            y = round(box["y_pct"] * canvas.height)
            w = round((box["x_pct"] + box["w_pct"]) * canvas.width) - x
            h = round((box["y_pct"] + box["h_pct"]) * canvas.height) - y
            with Image.open(io.BytesIO(crop)) as edited:
                canvas.paste(engine._fit_image_to_area(edited.convert("RGB"), w, h), (x, y))
        data = png_bytes(canvas)
    return data, art_boxes


def compose_episode_pages(
    episode_id: str,
    source: str,
    storyboard: dict,
    image_map: dict[str, str | GeneratedImage],
    template_override: dict | None = None,
    writing_mode: str = "horizontal",
) -> list[dict]:
    pages = storyboard.get("pages", [])
    engine = LayoutEngine()
    composed_pages_data: list[dict] = []

    for index, page_data in enumerate(pages, 1):
        page_number = page_data.get("page_number") or index
        layout = page_data.get("layout", "2x2")
        if template_override:
            override = template_override.get(page_number) or template_override.get(str(page_number))
            if override:
                layout = override

        panels = page_data.get("panels", [])
        panel_images: list[PanelImage] = []

        direction = storyboard.get("reading_direction", "ltr")
        page_art, art_boxes = _matching_page_art(engine, panels, image_map, layout, direction) if panels else (None, [])
        for panel in panels:
            panel_id = panel.get("panel_id", "")
            entry = image_map.get(panel_id)
            image_path = entry if isinstance(entry, str) else getattr(entry, "image_path", None)
            image_data = b""
            if not page_art and image_path:
                image_data = storage_service.get_object_bytes(settings.MINIO_BUCKET, image_path)
            if not page_art and not image_data:
                if source == "novel":
                    raise ValueError(f"分格 {panel_id} 的原画尚未生成或无法读取")
                img = Image.new("RGB", (1024, 1024), color=(235, 236, 240))
                draw = ImageDraw.Draw(img)
                draw.rectangle([8, 8, 1016, 1016], outline=(80, 80, 90), width=4)
                draw.text((28, 28), f"Missing Panel: {panel_id}", fill=(40, 40, 50))
                buf = io.BytesIO()
                img.save(buf, format="PNG")
                image_data = buf.getvalue()

            dialogues = [
                {
                    "speaker": d.get("speaker", ""),
                    "text": d.get("text", ""),
                    "type": d.get("type", "speech"),
                    "speaker_position": d.get("speaker_position", ""),
                    "custom_box": d.get("custom_box"),
                }
                for d in panel.get("dialogue", [])
            ]

            panel_images.append(
                PanelImage(
                    image_data=image_data,
                    panel_id=panel_id,
                    dialogues=dialogues,
                    position_hint=panel.get("position_hint", "center"),
                    face_zones=panel.get("face_zones", []),
                )
            )

        composed = engine.compose_page(
            layout, panel_images, page_number, writing_mode=writing_mode,
            reading_direction=direction, page_art=page_art, art_boxes=art_boxes,
        )

        object_key = storage_service.generate_object_key(f"layout/{episode_id}", f"page_{page_number}.png")
        storage_service.upload_file(
            settings.MINIO_BUCKET, object_key, composed.image_data, content_type="image/png"
        )

        composed_pages_data.append(
            {
                "page_number": page_number,
                "layout": layout,
                "writing_mode": composed.writing_mode,
                "image_path": object_key,
                "panel_boxes": composed.panel_boxes,
                "bubble_layouts": composed.bubble_layouts,
            }
        )

    return composed_pages_data


async def run_layout(
    db,
    self_task,
    run_id: str,
    episode_id: str,
    template_override: dict | None,
    trigger_writeback: bool = True,
    writing_mode: str = "horizontal",
    *,
    storyboard: dict | None = None,
) -> list[dict]:
    from app.models.episode import Episode
    from app.models.episode_memory import EpisodeMemory
    from app.models.generation_run import GenerationRun
    from app.services import generation_service
    from app.services.continuation_art import episode_continuation_art, storyboard_ending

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

        if storyboard is None:
            storyboard_memory = await generation_service.get_latest_storyboard(db, episode_id)
            if storyboard_memory is None:
                raise ValueError(f"No storyboard found for episode {episode_id}")
            storyboard = storyboard_memory.content

        continuation = await episode_continuation_art(db, episode)
        if continuation:
            storyboard = {**storyboard, "reading_direction": continuation.reading_direction}
        generated_images = await generation_service.get_generated_images(db, episode_id)
        image_map = selected_art_map(generated_images)

        composed_pages_data = await asyncio.to_thread(
            compose_episode_pages, episode_id, episode.source, storyboard, image_map, template_override, writing_mode,
        )

        await db.execute(
            delete(EpisodeMemory).where(
                EpisodeMemory.episode_id == episode_id,
                EpisodeMemory.type == "layout_result",
            )
        )
        result_content = {"pages": composed_pages_data}
        if continuation:
            result_content["handoff"] = storyboard_ending(storyboard)
        layout_memory = EpisodeMemory(
            id=str(uuid.uuid4()),
            episode_id=episode_id,
            type="layout_result",
            content=result_content,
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
