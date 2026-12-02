import io
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from PIL import Image

from app.core.layout_engine import LayoutEngine, PanelImage
from app.routers import generation
from app.schemas.generation import StoryboardUpdateRequest
from app.schemas.novel_adaptation import AdaptedPage, NovelPageScript
from app.services import novel_storyboard
from app.services.novel_storyboard import page_sources


def thumbnail(panels, kind="action"):
    return json.dumps({
        "page_kind": kind, "change": "有人来到门口", "leave_off_page": "路途",
        "panels": [{"shot": "手停在门上", "lines": lines} for lines in panels],
    })


def test_a_mistaken_identity_must_be_legible_to_the_reader():
    raw = json.loads(thumbnail([[{"type": "thought", "text": "咦？"}]], "reveal"))
    raw["recognition_name"] = "晴香"
    with pytest.raises(ValueError, match="recognition_name"):
        NovelPageScript.model_validate(raw)
    raw["panels"][0]["lines"][0]["text"] = "晴……晴香？"
    assert NovelPageScript.model_validate(raw).panels[0].lines[0].text == "晴……晴香？"


def test_private_motive_must_reach_the_reader_even_on_an_action_page():
    raw = json.loads(thumbnail([[]], "action"))
    raw["private_motive"] = "他仍然盼望父亲幸福"
    assert raw["private_motive"] in novel_storyboard.script_edit_note(NovelPageScript.model_validate(raw))
    raw["panels"][0]["lines"] = [{"type": "thought", "text": "可我是希望他幸福的。", "carries_motive": True}]
    assert novel_storyboard.script_edit_note(NovelPageScript.model_validate(raw)) is None


@pytest.mark.asyncio
async def test_failed_optional_edit_keeps_the_valid_script(monkeypatch):
    original = thumbnail([[]] * 4, "reveal")
    complete = AsyncMock(side_effect=[original, "invalid json"])
    monkeypatch.setattr(novel_storyboard, "_create_completion_text", complete)
    script = await novel_storyboard.request_script_stage(
        object(), SimpleNamespace(model="test", max_tokens=8192, provider_key="test"),
        "writer", {}, NovelPageScript.model_validate, stage="script", db=None, run=None, page_idx=1, page_count=1,
        review=novel_storyboard.script_edit_note,
    )
    assert script == NovelPageScript.model_validate_json(original)
    assert complete.await_count == 2


@pytest.mark.parametrize("revised_type", ["whisper", "thought"])
@pytest.mark.asyncio
async def test_trimming_keeps_a_request_audible_to_its_recipient(monkeypatch, revised_type):
    request = {"speaker": "林", "type": "speech", "speech_act": "request", "text": "能不能先把钥匙留给我？"}
    original = thumbnail([[request]] + [[]] * 3, "reveal")
    revision = thumbnail([[{**request, "type": revised_type, "text": "留下钥匙。"}], []], "reveal")
    monkeypatch.setattr(novel_storyboard, "_create_completion_text", AsyncMock(side_effect=[original, revision]))
    result = await novel_storyboard.request_script_stage(
        object(), SimpleNamespace(model="test", max_tokens=8192, provider_key="test"),
        "writer", {}, NovelPageScript.model_validate, stage="script", db=None, run=None, page_idx=1, page_count=1,
        review=novel_storyboard.script_edit_note,
    )
    expected = revision if revised_type == "whisper" else original
    assert result == NovelPageScript.model_validate_json(expected)


def test_short_passage_is_not_repeated_to_fill_the_page_budget():
    paragraphs = [
        SimpleNamespace(chapter_id="a", number=1, text="「扉を開けて！」"),
        SimpleNamespace(chapter_id="b", number=1, text="It costs 3.14 coins."),
    ]
    groups = page_sources(paragraphs, 18)
    assert groups == [[(p, p.text)] for p in paragraphs]


@pytest.mark.asyncio
async def test_stale_review_cannot_overwrite_a_newer_edit(monkeypatch):
    db = SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(id="episode")), scalar=AsyncMock(return_value=None))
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
async def test_storyboard_repairs_invalid_json_and_exposes_the_actual_page_request(monkeypatch):
    @asynccontextmanager
    async def client():
        yield object()

    malformed = '{"layout":"splash" "panels":[]}'
    valid = {"layout": "splash", "panels": [{"panel_id": "6-1", "scene": "门开了", "prompt": "Opened door",
                                             "source_numbers": [1], "visible_asset_numbers": []}]}
    complete = AsyncMock(side_effect=[thumbnail([[]]), malformed, json.dumps(valid)])
    monkeypatch.setattr(novel_storyboard, "get_raw_openai_client", client)
    monkeypatch.setattr(novel_storyboard, "get_active_llm_config", lambda _: SimpleNamespace(
        model="test", max_tokens=8192, provider_key="glm_coding",
    ))
    monkeypatch.setattr(novel_storyboard, "_create_completion_text", complete)
    run = SimpleNamespace(id="run", stage="novel_adapt", params={})
    db = SimpleNamespace(commit=AsyncMock(), get=AsyncMock(return_value=run))
    page = await novel_storyboard.draw_script_page(
        SimpleNamespace(id="episode", project_id="project"), run, {"title": "校园"},
        {"assets": [], "visual_profile": {}, "pages_per_episode": 32},
        [(SimpleNamespace(chapter_id="c", number=3), "门忽然开了。")], 6, {}, "zh-CN", db=db,
    )
    assert page["page_number"] == 6
    call = complete.await_args.kwargs
    assert call["response_format"] == {"type": "json_object"}
    messages = (await generation.get_storyboard_request("run", 6, db))["messages"]
    assert messages[:2] == complete.await_args_list[0].kwargs["messages"]
    assert messages[2:] == call["messages"]
    assert messages[-2]["content"] == malformed and "JSON 语法错误" in messages[-1]["content"]
    with pytest.raises(HTTPException, match="没有已记录"):
        await generation.get_storyboard_request("run", 5, db)
    run.params = {"script_system": "legacy system", "script_requests": {"6": messages[1:2]}}
    assert (await generation.get_storyboard_request("run", 6, db))["messages"] == [
        {"role": "system", "content": "legacy system"}, messages[1],
    ]


@pytest.mark.asyncio
async def test_editorial_pass_locks_recognition_line_silence_and_evidence(monkeypatch):
    @asynccontextmanager
    async def client():
        yield object()

    panel = dict(panel_id="1-1", scene="手停在门口", prompt="Hand pauses at the door",
                 source_numbers=[1], visible_asset_numbers=[])
    verbose = {**panel, "dialogue": [{"type": "narration", "text": "他的手停了下来。"}]}
    initial = thumbnail([verbose["dialogue"]] * 4, "reveal")
    edited = thumbnail([[], [{"text": "「晴……晴香？」", "speaker": "博道", "type": "thought"}], []], "reveal")
    wrong_layout = {"layout": "2x2", "panels": [panel] * 4}
    drawing = {"layout": "3_panels", "panels": [{**verbose, "panel_id": f"1-{i}"} for i in range(1, 4)]}
    complete = AsyncMock(side_effect=[initial, edited, json.dumps(wrong_layout), json.dumps(drawing)])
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
    assert complete.await_count == 4
    assert "visual reveal" in complete.await_args_list[1].kwargs["messages"][-1]["content"]
    assert "exactly 3" in complete.await_args_list[3].kwargs["messages"][-1]["content"]
    assert [[line["text"] for line in p["dialogue"]] for p in page["panels"]] == [[], ["晴……晴香？"], []]
    assert all(p["source_refs"][0]["start"] == 2 for p in page["panels"])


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


@pytest.mark.asyncio
async def test_next_page_resolves_shortened_name_before_attaching_character_refs(monkeypatch):
    @asynccontextmanager
    async def client():
        yield object()

    assets = [
        {"id": "lead", "name": "佐藤博道", "type": "character", "description": "School uniform",
         "appearances": {"c": [1]}},
        {"id": "shigure", "name": "时雨", "type": "character", "description": "Long hair",
         "appearances": {"c": [30]}},
        {"id": "nearby", "name": "铃木", "type": "character", "description": "Glasses",
         "appearances": {"c": [29]}},
        {"id": "later", "name": "另一卷的博道", "type": "character", "description": "Hat",
         "appearances": {"future": [30]}},
    ]
    paragraphs = [
        SimpleNamespace(chapter_id="c", number=1, text="佐藤博道走到门前。"),
        SimpleNamespace(chapter_id="c", number=30, text="博道睁大了眼睛，门外有人唤时雨。"),
    ]
    requested = []
    writer_requests = []

    async def complete(_client, *, messages, **_):
        prompt = json.loads(messages[1]["content"])
        closeup = prompt["page"] == 2
        if "passage" in prompt:
            writer_requests.append(prompt)
            return thumbnail([[
                {"speaker": "时雨", "type": "speech", "text": "等一下。"},
                {"speaker": "博道", "type": "speech", "text": "嗯？"},
            ] if closeup else [{"speaker": "博道", "type": "thought", "text": "是她吗？"}]])
        requested.append(prompt)
        return json.dumps({
            "layout": "splash",
            "panels": [{
                "panel_id": f"{prompt['page']}-1", "scene": "睁大眼睛" if closeup else "走到门前", "prompt": "The boy pauses",
                "characters": [{"name": "博道" if closeup else "佐藤博道"}], "source_numbers": [1],
                "dialogue": [
                    {"speaker": "时雨", "type": "speech", "text": "等一下。"},
                    {"speaker": "博道", "type": "speech", "text": "嗯？"},
                ] if closeup else [],
                # On page 2 the model's number points at the offscreen person mentioned in prose.
                "visible_asset_numbers": [1],
            }],
        })

    monkeypatch.setattr(novel_storyboard, "get_raw_openai_client", client)
    monkeypatch.setattr(novel_storyboard, "get_active_llm_config", lambda _: SimpleNamespace(
        model="test", max_tokens=8192, provider_key="test",
    ))
    monkeypatch.setattr(novel_storyboard, "_create_completion_text", complete)
    monkeypatch.setattr(novel_storyboard, "episode_paragraphs", AsyncMock(return_value=paragraphs))
    monkeypatch.setattr(novel_storyboard.generation_service, "get_latest_storyboard", AsyncMock(return_value=None))
    monkeypatch.setattr(novel_storyboard.generation_service, "save_storyboard", AsyncMock())
    db = SimpleNamespace(
        scalars=AsyncMock(return_value=[SimpleNamespace(id="c", analysis={})]),
        scalar=AsyncMock(return_value=None), add=lambda _: None, commit=AsyncMock(), delete=AsyncMock(),
    )
    board = await novel_storyboard.build_storyboard(
        db, SimpleNamespace(id="e", project_id="p"), SimpleNamespace(id="r", params={}),
        {"title": "门前", "synopsis": ""}, {"assets": assets, "visual_profile": {}, "pages_per_episode": 2}, "zh-CN",
    )
    assert [item["name"] for item in requested[0]["visible_asset_candidates"]] == ["佐藤博道"]
    assert [item["name"] for item in requested[1]["visible_asset_candidates"]] == ["时雨", "佐藤博道", "铃木"]
    assert requested[1]["previous_page"]["visible_characters"] == ["佐藤博道"]
    assert writer_requests[1]["previous_page"] == [{
        "image": "走到门前", "lettering": [{"speaker": "博道", "text": "是她吗？", "type": "thought"}],
    }]
    assert [page["panels"][0]["novel_asset_ids"] for page in board["pages"]] == [["lead"], ["lead"]]
    assert [line["type"] for line in board["pages"][1]["panels"][0]["dialogue"]] == ["offscreen", "speech"]


def test_numbered_character_still_works_without_resolvable_structured_cast():
    catalog = [{"id": "lead", "type": "character", "name": "佐藤博道"}]
    page = AdaptedPage(layout="splash", panels=[{
        "panel_id": "1-1", "scene": "Looking up", "prompt": "Boy looks up",
        "source_numbers": [1], "visible_asset_numbers": [1], "characters": [{"name": "Sato"}],
    }])
    assert novel_storyboard.panel_asset_ids(page.panels[0], catalog) == ["lead"]


@pytest.mark.parametrize(("direction", "first", "second", "expected"), [
    ("rtl", "top-left", "top-right", ["top-right", "top-left"]),
    ("ltr", "bottom-right", "bottom-left", ["bottom-left", "bottom-right"]),
    ("rtl", "top-left", "bottom-right", ["top-left", "bottom-right"]),
])
def test_two_balloons_follow_the_dialogue_order(direction, first, second, expected):
    lines = [{"type": "speech", "speaker": "A", "speaker_position": first},
             {"type": "offscreen", "speaker": "B", "speaker_position": second}]
    novel_storyboard.assign_dialogue_cues(lines, [], [], direction)
    assert [line["speaker_position"] for line in lines] == expected
    assert [line["speaker"] for line in lines] == ["A", "B"]
