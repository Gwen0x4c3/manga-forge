"""Compose final pages from existing panel art and storyboard lettering."""

from __future__ import annotations

import io

from PIL import Image, ImageDraw

from app.config import settings
from app.core.layout_engine import LayoutEngine, PanelImage
from app.services import storage_service


def compose_episode_pages(
    episode_id: str,
    source: str,
    storyboard: dict,
    image_map: dict[str, str],
    template_override: dict | None = None,
    writing_mode: str = "horizontal",
) -> list[dict]:
    pages = storyboard.get("pages", [])
    engine = LayoutEngine()
    composed_pages_data: list[dict] = []

    for page_data in pages:
        page_number = page_data.get("page_number", 1)
        layout = page_data.get("layout", "2x2")
        if template_override:
            override = template_override.get(page_number) or template_override.get(str(page_number))
            if override:
                layout = override

        panels = page_data.get("panels", [])
        panel_images: list[PanelImage] = []

        for panel in panels:
            panel_id = panel.get("panel_id", "")
            image_path = image_map.get(panel_id)
            image_data = storage_service.get_object_bytes(settings.MINIO_BUCKET, image_path) if image_path else None
            if not image_data:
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
            reading_direction=storyboard.get("reading_direction", "ltr"),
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
