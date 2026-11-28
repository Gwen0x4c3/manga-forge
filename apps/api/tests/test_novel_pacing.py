import io
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.core.layout_engine import LayoutEngine, PanelImage
from app.routers import generation
from app.schemas.generation import StoryboardUpdateRequest
from app.schemas.novel_adaptation import AdaptedPage
from app.services import novel_storyboard
from app.services.novel_storyboard import page_sources
from fastapi import HTTPException
from PIL import Image


def test_short_passage_is_not_repeated_to_fill_the_page_budget():
    paragraphs = [
        SimpleNamespace(chapter_id="a", number=1, text="「扉を開けて！」"),
        SimpleNamespace(chapter_id="b", number=1, text="It costs 3.14 coins."),
    ]
    groups = page_sources(paragraphs, 18)
    assert groups == [[(p, p.text)] for p in paragraphs]


@pytest.mark.asyncio
async def test_stale_review_cannot_overwrite_a_newer_edit(monkeypatch):
    db = SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(id="episode")))
    monkeypatch.setattr(generation.generation_service, "get_latest_storyboard",
                        AsyncMock(return_value=SimpleNamespace(id="new-board")))
    save = AsyncMock()
    monkeypatch.setattr(generation.generation_service, "save_storyboard", save)
    with pytest.raises(HTTPException) as error:
        await generation.update_episode_storyboard(
            "episode", StoryboardUpdateRequest(storyboard={}, expected_memory_id="old-board"), db,
        )
    assert error.value.status_code == 409
    save.assert_not_awaited()


def test_a_nearby_scene_break_wins_over_an_equal_word_count():
    paragraphs = [
        SimpleNamespace(chapter_id="a", number=i, text="x" * length)
        for i, length in enumerate([40, 5, 6, 49], 1)
    ]
    groups = page_sources(paragraphs, 2, scene_ends={("a", 2)})
    assert [[p.number for p, _ in group] for group in groups] == [[1, 2], [3, 4]]


@pytest.mark.asyncio
async def test_editorial_pass_keeps_visual_beats_and_cuts_redundant_captions(monkeypatch):
    @asynccontextmanager
    async def client():
        yield object()

    panel = dict(panel_id="1-1", scene="手停在门口", prompt="Hand pauses at the door",
                 source_numbers=[1], visible_asset_numbers=[])
    verbose = {**panel, "dialogue": [{"type": "narration", "text": "他的手停了下来。"}]}
    initial = {"layout": "2x2", "panels": [verbose] * 4}
    edited = {"layout": "3_reaction_strip", "panels": [panel] * 3}
    complete = AsyncMock(side_effect=[json.dumps(initial), json.dumps(edited)])
    monkeypatch.setattr(novel_storyboard, "get_raw_openai_client", client)
    monkeypatch.setattr(novel_storyboard, "get_active_llm_config", lambda _: SimpleNamespace(
        model="test", max_tokens=8192, provider_key="test",
    ))
    monkeypatch.setattr(novel_storyboard, "_create_completion_text", complete)
    page = await novel_storyboard.draw_script_page(
        SimpleNamespace(id="episode", project_id="project"), SimpleNamespace(id="run"), {"title": "归来"},
        {"assets": [], "visual_profile": {}, "pages_per_episode": 1},
        [(SimpleNamespace(chapter_id="c", number=2), "他的手停在了门口。")], 1, {}, "zh-CN",
    )
    assert complete.await_count == 2
    assert page["layout"] == "3_reaction_strip"
    assert all(not p["dialogue"] and p["source_refs"][0]["start"] == 2 for p in page["panels"])


@pytest.mark.parametrize(("layout", "count"), [("3_reaction_strip", 3), ("6_panels", 6), ("7_panels", 7)])
def test_new_layouts_fit_every_shot_and_preserve_manga_reading_order(layout, count):
    data = [
        dict(panel_id=str(i), scene="Looks up", prompt="An upward glance", source_numbers=[1], visible_asset_numbers=[])
        for i in range(count)
    ]
    assert len(AdaptedPage(layout=layout, panels=data).panels) == count
    engine = LayoutEngine()
    engine.PAGE_WIDTH, engine.PAGE_HEIGHT = 480, 680
    engine.MARGIN, engine.GAP, engine.FOOTER_HEIGHT = 12, 6, 12
    buf = io.BytesIO()
    Image.new("RGB", (20, 20), "grey").save(buf, format="PNG")
    page = engine.compose_page(layout, [PanelImage(buf.getvalue(), str(i)) for i in range(count)], 1,
                               reading_direction="rtl")
    boxes = page.panel_boxes
    assert [b["panel_id"] for b in boxes] == [str(i) for i in range(count)]
    if count == 3:
        assert boxes[1]["h_pct"] < min(boxes[0]["h_pct"], boxes[2]["h_pct"])
    for a, b in zip(boxes, boxes[1:]):
        if a["y_pct"] == b["y_pct"]:
            assert a["x_pct"] > b["x_pct"] + b["w_pct"]
        else:
            assert b["y_pct"] > a["y_pct"] + a["h_pct"]
    assert sum(b["w_pct"] * b["h_pct"] for b in boxes) > 0.85
