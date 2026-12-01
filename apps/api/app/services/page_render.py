"""One image generation per storyboard page, with local crops for the panel editor."""

from __future__ import annotations

import asyncio
import io
import math
import re
from itertools import groupby

from PIL import Image, ImageDraw, ImageOps

from app.config import settings
from app.core.layout_engine import LayoutEngine
from app.core.telemetry import usage_context
from app.models.generation_run import GenerationRun
from app.services import generation_service, storage_service

_IMAGE_NUMBERS = re.compile(r"\b(?:style reference image\(s\)|images?)\s+(\d+(?:,\s*\d+)*)", re.I)


def _png(im: Image.Image) -> bytes:
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def _coords(box, size):
    w, h = size
    left = round(box["x_pct"] * w)
    top = round(box["y_pct"] * h)
    return (left, top, max(left + 1, round((box["x_pct"] + box["w_pct"]) * w)),
            max(top + 1, round((box["y_pct"] + box["h_pct"]) * h)))


class PageArt:
    """The page preview and both render workflows share the exact same geometry and prompt."""

    negative_prompt = "lettering, speech bubbles, captions, panel numbers, watermark"

    def __init__(self, page: dict, reading_direction: str, size: tuple[int, int], *, backend: str | None = None):
        # Reserve the final attachment for the layout guide. Agy accepts three inputs in total.
        self._direct_refs = 2 if backend == "antigravity" else 5
        engine = LayoutEngine()
        self.page_number = page["page_number"]
        self.layout = page.get("layout") or "2x2"
        self.direction = reading_direction
        short, long = sorted(size)
        self.size = (short, long if short != long else round(short * engine.PAGE_HEIGHT / engine.PAGE_WIDTH / 8) * 8)
        self.boxes = [
            engine.relative_box(panel["panel_id"], box)
            for panel, box in zip(page["panels"], engine.panel_boxes(self.layout, len(page["panels"]), self.direction),
                                  strict=True)
        ]
        self.reference_images = []
        self._ref_numbers = {}
        self._briefs = []

    def add_panel(self, panel, prompt, negative_prompt, reference_images, reference_keys=None):
        box = self.boxes[len(self._briefs)]
        if box["panel_id"] != panel["panel_id"]:
            raise ValueError("绘制顺序和本页分镜不一致")
        numbers = []
        keys = reference_images if reference_keys is None else reference_keys
        for key, ref in zip(keys, reference_images, strict=True):
            if key not in self._ref_numbers:
                self.reference_images.append(ref)
                self._ref_numbers[key] = len(self.reference_images)
            numbers.append(self._ref_numbers[key])

        def global_labels(match):
            indices = [int(n) for n in match[1].split(",")]
            if any(n < 1 or n > len(numbers) for n in indices):
                return match[0]
            return "reference " + ", ".join(f"R{numbers[n - 1]}" for n in indices)

        x, y, right, bottom = _coords(box, (1000, 1000))
        brief = (f"Panel {len(self._briefs) + 1} · bounds ({x},{y}) to ({right},{bottom}). "
                 + _IMAGE_NUMBERS.sub(global_labels, prompt))
        if numbers:
            brief += "\nVisual references for this panel: " + ", ".join(f"R{n}" for n in numbers) + "."
        if negative_prompt:
            brief += f"\nAvoid within this panel: {negative_prompt}"
        self._briefs.append(brief)

    @property
    def prompt(self):
        direction = "right to left" if self.direction == "rtl" else "left to right"
        opening = (
            f"Draw ONE complete portrait manga page containing exactly {len(self.boxes)} panels. "
            f"Layout: {self.layout}. Read each row {direction}, then move down. Coordinates use a "
            "1000 by 1000 normalized grid with the origin at the top left. Match the specified frame edges, "
            "white gutters and outer margins. Each shot description applies inside its own frame. "
            "Stage the same characters, clothing and props consistently across the page. "
            "Leave the artwork unlettered; balloons, dialogue and folio will be typeset separately."
        )
        if self.reference_images:
            guide = ("The attached visual references R1 onward are in input order. "
                     if len(self.reference_images) <= self._direct_refs else
                     "The attached reference sheets contain tiles labeled R1 onward. ")
            opening += " " + guide + (
                "The last attachment is the blank layout guide; use its rectangles for panel placement. "
                "Keep reference sheets, guide markings and numbers out of the finished art."
            )
        return "\n\n".join([opening, *self._briefs])

    def attachments(self):
        if not self.reference_images:
            return []
        refs = self.reference_images
        if len(refs) > self._direct_refs:
            # Preserve every selected reference and its index without exceeding provider input limits.
            per_sheet = max(min(4, self._direct_refs), math.ceil(len(refs) / self._direct_refs))
            refs = []
            for start in range(0, len(self.reference_images), per_sheet):
                group = self.reference_images[start:start + per_sheet]
                cols = math.ceil(math.sqrt(len(group)))
                tile = min(512, 2048 // cols)
                sheet = Image.new("RGB", (cols * tile, math.ceil(len(group) / cols) * tile), "white")
                draw = ImageDraw.Draw(sheet)
                for pos, (data, _) in enumerate(group):
                    x, y = (pos % cols) * tile, (pos // cols) * tile
                    with Image.open(io.BytesIO(data)) as source:
                        thumb = ImageOps.contain(source.convert("RGB"), (tile - 8, tile - 36))
                    sheet.paste(thumb, (x + (tile - thumb.width) // 2, y + 32))
                    draw.text((x + 8, y + 4), f"R{start + pos + 1}", fill="black", font_size=22)
                refs.append((_png(sheet), "image/png"))
        guide = Image.new("RGB", self.size, "white")
        draw = ImageDraw.Draw(guide)
        for box in self.boxes:
            draw.rectangle(_coords(box, self.size), outline="black", width=2)
        return [*refs, (_png(guide), "image/png")]


def _ink_edge(image, axis, expected, start, end, outside):
    """Look near a planned frame edge for a continuous ink rule against a white gutter."""
    extent = image.width if axis == "x" else image.height
    radius = round(extent * 0.04)
    inset = max(1, (end - start) // 12)
    start, end = start + inset, end - inset
    if end <= start:
        return expected

    def pixels(pos):
        line = (pos, start, pos + 1, end) if axis == "x" else (start, pos, end, pos + 1)
        return image.crop(line).histogram()

    # Page generators sometimes enlarge an entire tier. A white channel bounded by two
    # ink rules identifies both rows even when the panel backgrounds are also white.
    if axis == "y" and radius < expected < extent - radius:
        band = range(max(0, expected - 2 * radius), min(extent, expected + 2 * radius + 1))
        rules = [pos for pos in band if sum(pixels(pos)[:96]) >= (end - start) * 0.83]
        spans = []
        for _, run in groupby(enumerate(rules), key=lambda pair: pair[1] - pair[0]):
            strip = [pos for _, pos in run]
            spans.append((strip[0], strip[-1]))
        edges = []
        for (_, upper), (lower, _) in zip(spans, spans[1:]):
            gap = lower - upper
            if 3 <= gap <= radius and all(
                sum(pixels(upper + round(gap * step / 4))[224:]) >= (end - start) * 0.86 for step in (1, 2, 3)
            ):
                edges.append(lower if outside < 0 else upper + 1)
        if edges:
            return min(edges, key=lambda pos: abs(pos - expected))

    # For single rules and outer margins prefer the closest edge with a white exterior.
    candidates = range(max(3, expected - radius), min(extent - 3, expected + radius + 1))
    for pos in sorted(candidates, key=lambda v: abs(v - expected)):
        if sum(pixels(pos)[:96]) >= (end - start) * 0.83:
            if sum(pixels(pos + outside * 3)[224:]) >= (end - start) * 0.86:
                return pos + (outside > 0)
    return expected


def measured_boxes(page, planned):
    gray = page.convert("L")
    gray.thumbnail((1100, 1100))
    w, h = gray.size
    measured = []
    for box in planned:
        left, top, right, bottom = _coords(box, gray.size)
        x1 = _ink_edge(gray, "x", left, top, bottom, -1)
        x2 = _ink_edge(gray, "x", right, top, bottom, 1)
        y1 = _ink_edge(gray, "y", top, left, right, -1)
        y2 = _ink_edge(gray, "y", bottom, left, right, 1)
        if x2 <= x1 or y2 <= y1 or (x1, y1, x2, y2) == (left, top, right, bottom):
            measured.append(box)
        else:
            measured.append({"panel_id": box["panel_id"], "x_pct": x1 / w, "y_pct": y1 / h,
                             "w_pct": (x2 - x1) / w, "h_pct": (y2 - y1) / h})
    return measured


def _store_page(episode_id, data, boxes):
    """Stage the page and all crop objects before making any of them selected in the database."""
    with Image.open(io.BytesIO(data)) as source:
        page = source.convert("RGB")
        prefix = f"generated/{episode_id}"
        page_path = storage_service.generate_object_key(prefix, "page.png")
        storage_service.upload_file(settings.MINIO_BUCKET, page_path, _png(page), "image/png")
        crops = []
        art_boxes = measured_boxes(page, boxes)
        for box in art_boxes:
            crop = page.crop(_coords(box, page.size))
            path = storage_service.generate_object_key(prefix, "panel.png")
            storage_service.upload_file(settings.MINIO_BUCKET, path, _png(crop), "image/png")
            crops.append(path)
    return page_path, crops, art_boxes


async def save_page_panels(agent, panels):
    for panel in panels:
        agent.last_generated_image = await generation_service.save_generated_image(
            agent.db, agent.run_id, agent.episode.id, panel["panel_id"], panel["image_path"],
            meta=panel["meta"], keep_history=True, commit=False,
        )


async def adopt_sample_page(agent, panels):
    # Publish the sample as selected render candidates in a single transaction.
    try:
        await save_page_panels(agent, panels)
        await agent.db.commit()
    except Exception:
        await agent.db.rollback()
        raise
    agent.rendered.update({panel["panel_id"]: panel["image_path"] for panel in panels})


async def draw_page(agent, art: PageArt, *, metas: list[dict], signature: str):
    if len(metas) != len(art.boxes) or len(art._briefs) != len(art.boxes) or not metas:
        raise ValueError("本页分镜资料不完整")
    refs = await asyncio.to_thread(art.attachments)
    run = await agent.db.get(GenerationRun, agent.run_id) if agent.episode.source == "novel" else None
    if run:
        params = dict(run.params or {})
        params.pop("preparing_page_number", None)
        params["current_page_request"] = {
            "page_number": art.page_number, "prompt": art.prompt, "negative_prompt": art.negative_prompt,
        }
        run.params = params
        await agent.db.commit()
    with usage_context(project_id=agent.episode.project_id, episode_id=agent.episode.id, generation_run_id=agent.run_id,
                       operation="image_generate", panel_id=f"page-{art.page_number}"):
        result = await agent.backend.generate(
            prompt=art.prompt, negative_prompt=art.negative_prompt, size=art.size,
            model=agent.image_model or None, reference_images=refs or None,
            context={
                "require_reference_images": bool(refs) and agent.episode.source == "novel",
                "render_unit": "page",
            },
        )
    page_path, crops, art_boxes = await asyncio.to_thread(_store_page, agent.episode.id, result.image_data, art.boxes)
    panels = [
        {
            "panel_id": box["panel_id"], "image_path": path,
            "meta": {
                **result.meta, **meta, "page_art_path": page_path, "page_signature": signature,
                "page_number": art.page_number, "page_box": box, "art_box": art_box,
                "submitted_prompt": art.prompt, "submitted_negative_prompt": art.negative_prompt,
            },
        }
        for meta, box, path, art_box in zip(metas, art.boxes, crops, art_boxes, strict=True)
    ]
    try:
        if not run or not (run.params or {}).get("sample_page_number"):
            await save_page_panels(agent, panels)
        else:
            run.params = {
                **run.params, "sample_page_image_path": page_path, "sample_page_signature": signature,
                "sample_panel_images": panels,
            }
        if run:
            params = dict(run.params)
            params.pop("current_page_request", None)
            params["pages_completed"] = params.get("pages_completed", 0) + 1
            run.params = params
        await agent.db.commit()
    except Exception:
        await agent.db.rollback()
        raise
    agent.page_image_requests += 1
    agent.rendered.update({panel["panel_id"]: panel["image_path"] for panel in panels})
