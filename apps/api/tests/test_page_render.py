import asyncio
import io
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image, ImageChops, ImageColor

from app.core.image_backend import AntigravityImageBackend
from app.core.layout_engine import LayoutEngine, PanelImage
from app.services import episode_layout
from app.services.page_render import PageArt


def png(color):
    output = io.BytesIO()
    Image.new("RGB", (32, 32), color).save(output, "PNG")
    return output.getvalue()


def test_many_references_fit_one_page_request_and_keep_panel_order():
    panels = [{"panel_id": "a"}, {"panel_id": "b"}]
    art = PageArt({"page_number": 1, "layout": "2_horizontal", "panels": panels}, "rtl", (768, 768))
    refs = [(png((32 * i, 32, 32)), "image/png") for i in range(7)]
    art.add_panel(panels[0], "Image 1 is the protagonist", "", refs[:4])
    art.add_panel(panels[1], "Images 1, 3, 4 are by the door", "", refs[3:])
    assert art.boxes[0]["x_pct"] > art.boxes[1]["x_pct"]
    assert art.reference_images == refs
    assert "reference R4, R6, R7" in art.prompt
    sheets = art.attachments()
    assert len(sheets) == 3  # Two labeled reference sheets and the wireframe.
    assert Image.open(io.BytesIO(sheets[-1][0])).size == art.size


@pytest.mark.parametrize(("direction", "first", "last"), [("rtl", "right", "left"), ("ltr", "left", "right")])
def test_prompt_names_the_physical_frame_for_each_shot(direction, first, last):
    panels = [{"panel_id": str(i)} for i in range(1, 8)]
    art = PageArt({"page_number": 1, "layout": "7_panels", "panels": panels}, direction, (768, 1024))
    for panel in panels:
        art.add_panel(panel, f"Shot {panel['panel_id']}", "", [])
    expected = [(1, first), (1, last), (2, first), (2, last), (3, first), (3, "center"), (3, last)]
    for index, (row, slot) in enumerate(expected, 1):
        brief = next(part for part in art.prompt.split("\n\n") if part.startswith(f"Panel {index} ·"))
        assert f"row {row}, {slot} · bounds" in brief and brief.endswith(f"Shot {index}")


def test_full_width_shots_precede_the_lettering_handoff():
    panels = [{"panel_id": "a"}, {"panel_id": "b"}]
    art = PageArt({"page_number": 1, "layout": "2_vertical", "panels": panels}, "rtl", (768, 1024))
    for panel in panels:
        art.add_panel(panel, "The caller listens.", "", [])
    _, first, second, handoff = art.prompt.split("\n\n")
    assert "row 1, full width" in first and "row 2, full width" in second
    assert "letterer" in handoff and "balloon outline" in handoff


def test_lettering_uses_the_intact_page_and_honors_replacement_panels(monkeypatch):
    panels = [{"panel_id": "one"}, {"panel_id": "two"}]
    page = {"page_number": 1, "layout": "2_vertical", "panels": panels}
    board = {"pages": [page]}
    monkeypatch.setattr(LayoutEngine, "PAGE_WIDTH", 600)
    monkeypatch.setattr(LayoutEngine, "PAGE_HEIGHT", 850)
    art = PageArt(page, "ltr", (768, 1024))
    selected = [
        SimpleNamespace(panel_id=p["panel_id"], image_path=p["panel_id"],
                        meta={"page_art_path": "original", "page_box": b})
        for p, b in zip(panels, art.boxes, strict=True)
    ]
    objects = {"original": png("red"), "one": png("green"), "two": png("blue")}
    reads = []

    def fetch(bucket, key):
        reads.append(key)
        return objects[key]

    store = episode_layout.storage_service
    monkeypatch.setattr(store, "get_object_bytes", fetch)
    monkeypatch.setattr(store, "upload_file", lambda bucket, key, data, **kwargs: objects.update({key: data}))

    def compose():
        result, = episode_layout.compose_episode_pages("ep", "novel", board, episode_layout.selected_art_map(selected))
        return Image.open(io.BytesIO(objects[result["image_path"]])).convert("RGB")

    panels[0]["dialogue"] = [{"speaker": "小林", "text": "欢迎回来！"}]
    assert compose().getpixel((0, 0)) == (255, 0, 0)
    assert reads == ["original"]

    # Selecting a single-panel repair changes the finished page, with no image model involved.
    reads.clear()
    selected[1].meta = {}
    image = compose()
    assert reads == ["one", "two"]
    assert image.getpixel((0, 0)) == (255, 255, 255)
    assert image.getpixel((300, 620)) == (0, 0, 255)


def test_real_ink_rules_move_lettering_and_crops_off_the_gutter():
    from app.services.page_render import measured_boxes
    from PIL import ImageDraw

    page = {"page_number": 1, "layout": "2_vertical", "panels": [{"panel_id": "a"}, {"panel_id": "b"}]}
    art = PageArt(page, "ltr", (600, 850))
    image = Image.new("RGB", (600, 850), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((16, 16, 584, 441), fill="silver", outline="black", width=2)
    draw.rectangle((16, 450, 584, 823), fill="silver", outline="black", width=2)
    # Place the planned rule in the gutter, close enough to either frame.
    estimated = [{**art.boxes[0], "h_pct": 0.50}, {**art.boxes[1], "y_pct": 447 / 850, "h_pct": 0.44}]
    top, bottom = measured_boxes(image, estimated)
    assert abs((top["y_pct"] + top["h_pct"]) * 850 - 442) <= 2
    assert abs(bottom["y_pct"] * 850 - 450) <= 2
    assert measured_boxes(Image.new("RGB", (600, 850), "white"), estimated) == estimated

    # Agy can stretch the first tier and leave paper white on both sides of each rule.
    image = Image.new("RGB", (600, 850), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((16, 16, 584, 472), outline="black", width=2)
    draw.rectangle((16, 486, 584, 823), outline="black", width=2)
    top, bottom = measured_boxes(image, estimated)
    assert abs((top["y_pct"] + top["h_pct"]) * 850 - 473) <= 2
    assert abs(bottom["y_pct"] * 850 - 486) <= 2


def test_agy_packs_three_references_and_keeps_the_layout_guide():
    panel = {"panel_id": "door"}
    art = PageArt({"page_number": 1, "panels": [panel], "layout": "splash"}, "rtl", (512, 768), backend="antigravity")
    refs = [(png(color), "image/png") for color in ("red", "green", "blue")]
    art.add_panel(panel, "Images 1, 2, 3 show the doorway.", "", refs)
    sheets = art.attachments()
    assert len(sheets) == 3
    assert "tiles labeled R1" in art.prompt and "reference R1, R2, R3" in art.prompt
    assert Image.open(io.BytesIO(sheets[-1][0])).size == art.size


@pytest.mark.parametrize("direction, corner", [("rtl", "right"), ("ltr", "left")])
def test_open_reveal_keeps_reading_order_references_and_lettering_space(direction, corner):
    panels = [{"panel_id": str(i), "dialogue": []} for i in range(3)]
    panels[0]["dialogue"] = [{"text": "Wait!", "speaker_position": "top-right"}]
    art = PageArt({"page_number": 1, "layout": "3_reveal", "panels": panels}, direction, (600, 850),
                  backend="antigravity")
    refs = [(png(color), "image/png") for color in ("blue", "green", "red")]
    for p in panels:
        art.add_panel(p, "Open the door.", "", refs)
    assert art.attachments() == refs
    assert f"small upper-{corner} insert" in art.prompt
    assert "whole page, origin top left" in art.prompt and "Wait!" not in art.prompt
    assert "blank layout guide" not in art.prompt and "Match the specified frame edges" not in art.prompt
    first, focal, last = art.boxes
    assert (first["x_pct"] > focal["x_pct"]) == (direction == "rtl")
    assert focal["h_pct"] > 2 * first["h_pct"] and last["y_pct"] > focal["h_pct"]
    assert last["w_pct"] > .9


def test_open_reveal_keeps_art_outside_a_replaced_inset(monkeypatch):
    engine = LayoutEngine()
    panels = [{"panel_id": str(i)} for i in range(3)]
    boxes = PageArt({"page_number": 1, "layout": "3_reveal", "panels": panels}, "rtl", (600, 850)).boxes
    selected = {b["panel_id"]: SimpleNamespace(meta={"page_art_path": "master", "page_box": b}) for b in boxes}
    selected["0"] = "retouched"
    colors = {"master": png("blue"), "retouched": png("red")}
    monkeypatch.setattr(episode_layout.storage_service, "get_object_bytes", lambda bucket, path: colors[path])
    data, actual = episode_layout._matching_page_art(engine, panels, selected, "3_reveal", "rtl")
    page = Image.open(io.BytesIO(data))
    assert actual == boxes
    assert page.getpixel((26, 3)) == (255, 0, 0)
    assert page.getpixel((26, 13)) == (0, 0, 255)


def test_offscreen_speech_drops_the_tail_at_the_chosen_balloon_position():
    engine = LayoutEngine()

    def draw(style, override=None):
        canvas = Image.new("RGBA", (620, 750), "silver")
        dialogue = {"speaker": "Caller", "type": style, "text": "Hello?", "speaker_position": "bottom-left"}
        if override:
            dialogue["custom_box"] = {"style": override}
        meta, = engine._render_panel_dialogues(canvas, PanelImage(b"", "p", [dialogue]), 0, 0, 620, 750)
        return canvas.convert("RGB"), meta

    remote, meta = draw("offscreen")
    assert meta["speaker"] == "Caller" and meta["style"] == "offscreen" and meta["y_pct"] > 0.5
    spoken, _ = draw("speech")
    difference = ImageChops.difference(remote, spoken).getbbox()
    assert difference and difference[3] - difference[1] <= 24
    edited, _ = draw("offscreen", "speech")
    assert not ImageChops.difference(edited, spoken).getbbox()


@pytest.mark.parametrize("count", [3, 8])
def test_agy_bridge_sends_originals_or_numbered_tiles_in_one_request(count, tmp_path, monkeypatch):
    colors = ["red", "green", "blue", "orange", "pink", "purple", "brown", "navy"][:count]
    refs = [(png(color), "image/png") for color in colors]
    backend = AntigravityImageBackend(endpoint=str(tmp_path))
    prompt = f"Image 1 shows the face. Image {count} shows the costume."

    async def answer_request(_):
        request_file, = (tmp_path / "requests").glob("*.json")
        request = json.loads(request_file.read_text())
        paths = [Path(p) for p in request["image_paths"]]
        if count == 3:
            assert [p.read_bytes() for p in paths] == [data for data, _ in refs]
            assert request["prompt"] == prompt
        else:
            assert len(paths) <= 3
            assert "reference R8 shows the costume" in request["prompt"]
            assert "R8: navy" in request["prompt"]
            expected = [ImageColor.getrgb(color) for color in colors]
            found = []
            for path in paths:
                with Image.open(path) as sheet:
                    thumbnail = sheet.resize((16, 16), Image.Resampling.NEAREST)
                    pixels = (thumbnail.getpixel((x, y)) for y in range(16) for x in range(16))
                    found.extend(dict.fromkeys(pixel for pixel in pixels if pixel in expected))
            assert found == expected
        (tmp_path / "outputs" / request_file.name).write_text(json.dumps({"image_path": str(paths[0])}))

    monkeypatch.setattr(asyncio, "sleep", answer_request)
    result = asyncio.run(backend.generate(prompt, reference_images=refs, context={"reference_labels": colors}))
    assert result.image_data
