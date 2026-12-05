"""One image generation per storyboard page, with local crops for the panel editor."""

from __future__ import annotations

import asyncio
import io
import logging
from itertools import groupby

from PIL import Image, ImageDraw

from app.config import settings
from app.core.image_references import AGY_MAX_IMAGE_INPUTS, label_reference_numbers, pack_reference_images, png_bytes
from app.core.layout_engine import LayoutEngine, PanelImage
from app.core.telemetry import usage_context
from app.models.generation_run import GenerationRun
from app.services import generation_service, storage_service
from app.services.novel_production import review_art

logger = logging.getLogger(__name__)


def _coords(box, size):
    w, h = size
    left = round(box["x_pct"] * w)
    top = round(box["y_pct"] * h)
    return (left, top, max(left + 1, round((box["x_pct"] + box["w_pct"]) * w)),
            max(top + 1, round((box["y_pct"] + box["h_pct"]) * h)))


def _frame_location(box, boxes):
    y = box["y_pct"]
    row = 1 + len({frame["y_pct"] for frame in boxes if frame["y_pct"] < y})
    columns = sorted(frame["x_pct"] for frame in boxes if frame["y_pct"] == y)
    slots = {1: ("full width",), 2: ("left", "right"), 3: ("left", "center", "right")}
    index = columns.index(box["x_pct"])
    position = slots[len(columns)][index] if len(columns) in slots else f"column {index + 1} from the left"
    return f"row {row}, {position}"


class PageArt:
    """The page preview and both render workflows share the exact same geometry and prompt."""

    negative_prompt = "lettering, speech bubbles, captions, panel numbers, watermark"

    def __init__(self, page: dict, reading_direction: str, size: tuple[int, int], *, backend: str | None = None):
        self.engine = LayoutEngine()
        self.page_number = page["page_number"]
        self.layout = page.get("layout") or "2x2"
        self.open_reveal = self.layout == "3_reveal" and len(page["panels"]) == 3
        # An open reveal uses the whole attachment budget for visual references.
        self._direct_refs = 5
        if backend == "antigravity":
            self._direct_refs = AGY_MAX_IMAGE_INPUTS if self.open_reveal else AGY_MAX_IMAGE_INPUTS - 1
        self.direction = reading_direction
        short, long = sorted(size)
        height = long if short != long else round(short * self.engine.PAGE_HEIGHT / self.engine.PAGE_WIDTH / 8) * 8
        self.size = (short, height)
        anchors = self.engine.panel_boxes(self.layout, len(page["panels"]), self.direction)
        self.boxes = [
            self.engine.relative_box(panel["panel_id"], box) for panel, box in zip(page["panels"], anchors, strict=True)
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

        number = len(self._briefs) + 1
        if self.open_reveal:
            start, across = ("right", "left") if self.direction == "rtl" else ("left", "right")
            position = (f"small upper-{start} insert", f"dominant open upper-{across} image", "bottom closing beat")
            placement = position[number - 1]
        else:
            x, y, right, bottom = _coords(box, (1000, 1000))
            placement = f"{_frame_location(box, self.boxes)} · bounds ({x},{y}) to ({right},{bottom})"
        brief = f"Panel {number} · {placement}. " + label_reference_numbers(prompt, numbers)
        if self.open_reveal:
            shot = PanelImage(b"", panel["panel_id"], panel.get("dialogue", []), face_zones=panel.get("face_zones", []))
            zones = []
            for bubble in self.engine.planned_bubbles(shot, box):
                x, y = bubble["page_x_pct"], bubble["page_y_pct"]
                zones.append(f"x {x:.0%}–{x + bubble['page_w_pct']:.0%}, y {y:.0%}–{y + bubble['page_h_pct']:.0%}")
            if zones:
                brief += ("\nLater lettering will cover " + "; ".join(zones) + " (whole page, origin top left). "
                          "Continue the surrounding scenery naturally through those areas. These are invisible "
                          "placement notes: no blank placards, outlined caption boxes or white cutouts. "
                          "Stage eyes, mouths and key hands clear of the lettering.")
        if numbers:
            brief += "\nVisual references for this panel: " + ", ".join(f"R{n}" for n in numbers) + "."
        if negative_prompt:
            brief += f"\nAvoid within this panel: {negative_prompt}"
        if (self.open_reveal and number == 2 and panel.get("characters")
                and panel.get("camera") in {"medium", "close-up"}):
            brief += (
                "\nFinal crop for a character's entrance or expression: a face-and-shoulders portrait, "
                "the head about one third of the page width. Crop through clothing and surrounding scenery. "
                "Keep the face across from the opening insert; let hair or a shoulder run into its gutter. "
                "For a two-person action or an object reveal, frame the contact or object at that scale instead."
            )
        self._briefs.append(brief)

    @property
    def prompt(self):
        direction = "right to left" if self.direction == "rtl" else "left to right"
        staging = (
            "Design a single visual reveal. Beat 1 is a small opening insert in the reading-side corner. "
            "Beat 2 owns the upper two thirds: bring the focal subject close, give its silhouette open paper, "
            "and let it break a border or extend beneath the corner insert. For a character reveal, crop "
            "close enough to read the eyelids and tilt of the head at thumbnail size. Let a glance, an "
            "unfinished gesture or a shift of weight carry the emotion. For an object, magnify its telling detail. "
            "Use the eye or gesture to lead into beat 3 across the bottom third. Group the closing action "
            "where the reader can see the expressions between balloons. Simplify incidental scenery. "
            "Only the opening insert needs a complete frame; keep each action, face and lettering area distinct."
            if self.open_reveal else
            "Coordinates use a 1000 by 1000 normalized grid with the origin at the top left. Match the "
            "specified frame edges, white gutters and outer margins. Each shot stays inside its own frame."
        )
        opening = (
            f"Draw ONE complete portrait manga page containing exactly {len(self.boxes)} panels. "
            f"Layout: {self.layout}. Read each row {direction}, then move down. {staging} "
            "Draw each scripted beat at one readable instant: make the gaze, gesture or contact with a prop "
            "legible at the specified shot scale. In a continuous scene, carry the hand holding a prop, the "
            "eyeline and the positions of people and objects through the cut unless the script changes them. "
            "As a recurring face turns or reacts, preserve its jaw shape, eye spacing and hairline; express the "
            "change through brows, eyelids, mouth and posture. Let the pictured action carry the dialogue. "
            "Leave the artwork unlettered; balloons, dialogue and folio will be typeset separately."
        )
        if self.reference_images:
            guide = ("The attached visual references R1 onward are in input order. "
                     if len(self.reference_images) <= self._direct_refs else
                     "The attached reference sheets contain tiles labeled R1 onward. ")
            opening += " " + guide
            if not self.open_reveal:
                opening += "The last attachment is the blank layout guide; use its rectangles for panel placement. "
            opening += "Keep reference sheets, guide markings and numbers out of the finished art."
        finish = (
            "Keep the open paper continuous around the focal silhouette." if self.open_reveal else
            "Fill every frame through to its edges, including the space around speaking faces."
        )
        lettering = (
            f"Deliver the artist's layer to the letterer. {finish} "
            "All words in the brief are directions for the artist. "
            "The letterer will add every word, balloon outline, sound effect and page number on another layer."
        )
        return "\n\n".join([opening, *self._briefs, lettering])

    def attachments(self):
        if not self.reference_images:
            return []
        refs = pack_reference_images(self.reference_images, self._direct_refs)
        if self.open_reveal:
            return refs
        guide = Image.new("RGB", self.size, "white")
        draw = ImageDraw.Draw(guide)
        for box in self.boxes:
            draw.rectangle(_coords(box, self.size), outline="black", width=2)
        return [*refs, (png_bytes(guide), "image/png")]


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


def _store_page(episode_id, data, boxes, *, measure_frames=True):
    """Stage the page and all crop objects before making any of them selected in the database."""
    with Image.open(io.BytesIO(data)) as source:
        page = source.convert("RGB")
        prefix = f"generated/{episode_id}"
        page_path = storage_service.generate_object_key(prefix, "page.png")
        storage_service.upload_file(settings.MINIO_BUCKET, page_path, png_bytes(page), "image/png")
        crops = []
        art_boxes = measured_boxes(page, boxes) if measure_frames else boxes
        for box in art_boxes:
            crop = page.crop(_coords(box, page.size))
            path = storage_service.generate_object_key(prefix, "panel.png")
            storage_service.upload_file(settings.MINIO_BUCKET, path, png_bytes(crop), "image/png")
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


async def check_proof(agent, run, art, refs, original, generate):
    first = await review_art(agent, art, refs, original.image_data)
    status = "unverified" if first is None else "passed" if first.issue == "none" else "flagged"
    result, prompt = original, art.prompt
    used = run.params.get("auto_redraws_used", 0)
    if status == "flagged" and used < run.params["auto_redraw_limit"]:
        instruction = f"Correct panel {first.panel}: {first.correction}. Preserve the other shots and their references."
        amended = art.prompt + "\n\n" + instruction
        run.params = {**run.params, "auto_redraws_used": used + 1,
                      "current_page_request": {**run.params["current_page_request"], "prompt": amended}}
        await agent.db.commit()  # Reserve the paid retry before submitting it, including on worker redelivery.
        try:
            candidate = await generate(amended)
            checked = await review_art(agent, art, refs, candidate.image_data)
            if checked and checked.issue == "none":
                result, prompt, status = candidate, amended, "corrected"
        except Exception as exc:
            logger.warning("Optional redraw failed for page %s (%s)", art.page_number, type(exc).__name__)
    entry = {"status": status}
    if first and first.issue != "none":
        entry.update(issue=first.issue, panel=first.panel, evidence=first.evidence)
    run.params = {**run.params, "proof_results": {**run.params.get("proof_results", {}), str(art.page_number): entry}}
    return result, prompt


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
    async def generate(prompt):
        with usage_context(project_id=agent.episode.project_id, episode_id=agent.episode.id,
                           generation_run_id=agent.run_id, operation="image_generate",
                           panel_id=f"page-{art.page_number}"):
            agent.page_image_requests += 1
            return await agent.backend.generate(
                prompt=prompt, negative_prompt=art.negative_prompt, size=art.size,
                model=agent.image_model or None, reference_images=refs or None,
                context={
                    "require_reference_images": (bool(refs) and agent.episode.source == "novel")
                    or getattr(agent, "style_pinned", False),
                    "render_unit": "page",
                },
            )
    prompt = art.prompt
    result = await generate(prompt)
    if run and art.page_number in (run.params or {}).get("proof_pages", []):
        result, prompt = await check_proof(agent, run, art, refs, result, generate)
    page_path, crops, art_boxes = await asyncio.to_thread(
        _store_page, agent.episode.id, result.image_data, art.boxes, measure_frames=not art.open_reveal,
    )
    panels = [
        {
            "panel_id": box["panel_id"], "image_path": path,
            "meta": {
                **result.meta, **meta, "page_art_path": page_path, "page_signature": signature,
                "page_number": art.page_number, "page_box": box, "art_box": art_box,
                "submitted_prompt": prompt, "submitted_negative_prompt": art.negative_prompt,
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
            if "pages_done" in params:
                params["pages_done"] = [*params["pages_done"], art.page_number]
            run.params = params
        await agent.db.commit()
    except Exception:
        await agent.db.rollback()
        raise
    agent.rendered.update({panel["panel_id"]: panel["image_path"] for panel in panels})
