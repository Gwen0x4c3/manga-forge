"""Check provenance and identical continuation reference selection in render planning."""

import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.episode_page import EpisodePage
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation, NovelContinuationEpisode
from app.models.project import Project
from app.routers.novel_render import router
from app.services import episode_layout, novel_render, novel_storyboard, render_agent, storage_service
from app.services.continuation_art import episode_continuation_art, freeze_continuation_art, storyboard_ending
from app.services.novel_storyboard import episode_paragraphs
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter, novel_app  # noqa: F401
from test_page_render import png


def test_continuation_preview_uses_frozen_cut_and_approved_manga_portrait(novel_app, monkeypatch):  # noqa: F811
    api, engine = novel_app
    api.include_router(router, prefix="/api/v1/novels")
    cut = {"chapter_id": "source-chapter", "start": 2, "end": 2}
    title = "The next scene"
    entry = {
        "id": "novel-lead", "name": "Lead", "type": "character", "locked": True,
        "description": "A whole-book secret", "appearances": {"source-chapter": [2]},
    }

    with Session(engine) as db:
        db.add_all([
            Project(id="manga", title="The comic", canon_rules={"reading_direction": "ltr"}),
            Branch(id="official", project_id="manga", name="Official", is_default=True),
            Branch(id="ai-edition", project_id="manga", name="AI", is_default=False),
            NovelSeries(id="overlord", title="The novel"),
            NovelVolume(id="source-vol", series_id="overlord", title=title, number=1, source_hash="vol"),
            NovelChapter(id="source-chapter", volume_id="source-vol", number=1, title=title),
            NovelParagraph(chapter_id="source-chapter", number=1, text="Knocks on the door."),
            NovelParagraph(chapter_id="source-chapter", number=2, text="Opens the door."),
            Episode(id="official-1", project_id="manga", branch_id="official", number=1, source="import_local"),
            Episode(id="official-2", project_id="manga", branch_id="official", number=2, source="import_local"),
            Episode(id="next", project_id="manga", branch_id="ai-edition", number=2, source="novel"),
            EpisodePage(id="style-page", episode_id="official-1", page_index=0, image_path="interior.png"),
            EpisodePage(id="last-page", episode_id="official-1", page_index=1, image_path="ending.png"),
            EpisodePage(id="trailer-page", episode_id="official-1", page_index=2, image_path="trailer.png"),
            EpisodePage(id="future-page", episode_id="official-2", page_index=0, image_path="future.png"),
            Asset(id="manga-lead", project_id="manga", name="Lead", type="character",
                  description="Later plot", episode_ids={"official-1": True, "official-2": True}),
            Asset(id="novel-lead", project_id="overlord", name="Lead", type="character"),
            AssetImage(id="official-current", asset_id="manga-lead", kind="reference", image_path="lead.png",
                       meta={"source_episode_id": "official-1", "page_index": 0, "manual_primary": True}),
            AssetImage(id="official-future", asset_id="manga-lead", kind="reference", image_path="future-lead.png",
                       meta={"source_episode_id": "official-2", "manual_primary": True, "cropped_manually": True}),
            AssetImage(id="book-current", asset_id="novel-lead", kind="reference", image_path="book.png",
                       meta={"source": "novel_illustration", "source_chapter_id": "source-chapter",
                             "source_paragraph_number": 2}),
        ])
        db.flush()
        spec = {"episode_id": "next", "sources": [cut]}
        plan = asyncio.run(freeze_continuation_art(AsyncSessionAdapter(db), "manga", {
            "continuation": {
                "base_episode_id": "official-1", "base_page_number": 2,
                "branch_id": "ai-edition", "series_id": "overlord",
            },
            "assets": [entry], "episodes": [spec], "visual_profile": {},
        }))
        pages = plan["continuation"]["page_references"]
        assert [r["id"] for r in pages] == ["style-page"]
        # A saved plan may still include the original handoff page. Keep it available for manual selection.
        pages.append({**pages[0], "id": "last-page", "image_path": "ending.png", "ending": True})
        paragraphs = asyncio.run(episode_paragraphs(AsyncSessionAdapter(db), spec, series_id="overlord"))
        assert [paragraph.text for paragraph in paragraphs] == ["Opens the door."]
        db.add(NovelAdaptation(id="adapt", project_id="manga", payload=plan))
        db.add(NovelContinuationEpisode(episode_id="next", series_id="overlord", plan_id="adapt"))
        db.add_all(GenerationRun(id=run_id, episode_id="next", stage="render", params={})
                   for run_id in ("full", "repair"))
        db.add(GenerationRun(id="layout", episode_id="next", stage="layout", params={}))
        db.commit()

    panel = {
        "panel_id": "p1", "novel_asset_ids": ["novel-lead"], "source_refs": [cut],
        "prompt": "Opens the door.", "scene": "The door is open.", "items": ["lantern"],
    }
    board = {"pages": [{"layout": "splash", "panels": [panel]}],
             "novel_assets": [{**entry, "manga_asset_id": "injected"}], "novel_visual_profile": {}}
    client = TestClient(api)
    api_base = "/api/v1/novels"
    assert client.get(f"{api_base}/series/manga/plans/adapt/episodes/0/asset-readiness").json() == {
        "basis": "outline", "suggestions": [],
    }
    url = f"{api_base}/episodes/next/render-preview"
    response = client.post(url, json={"storyboard": board})
    assert response.status_code == 200, response.text
    preview = response.json()
    refs = preview["pages"][0]["references"]
    assert refs[0]["image_id"] == "official-current"
    assert [r["style_reference_id"] for r in refs[1:]] == ["official:style-page"]
    assert "official manga body page" in preview["pages"][0]["prompt"]
    assert "Read each row left to right" in preview["pages"][0]["prompt"]
    assert "whole-book secret" not in preview["pages"][0]["prompt"]
    assert [image["image_id"] for image in preview["asset_options"][0]["images"]] == [
        "official-current", "book-current",
    ]
    custom = {**board, "novel_visual_profile": {"follow_manga_style": False}}
    custom_preview = client.post(url, json={"storyboard": custom}).json()
    assert [ref["image_id"] for ref in custom_preview["pages"][0]["references"]] == ["official-current"]
    assert "official manga body page" not in custom_preview["pages"][0]["prompt"]

    panel["novel_style_reference_ids"] = ["official:last-page"]
    selected = client.post(url, json={"storyboard": board}).json()["pages"][0]["references"]
    assert selected[-1]["style_reference_id"] == "official:last-page"
    del panel["novel_style_reference_ids"]
    panel["novel_reference_assets"] = [{"asset_id": "novel-lead", "image_id": "book-current"}]
    override = client.post(url, json={"storyboard": board})
    assert override.json()["pages"][0]["references"][0]["image_id"] == "book-current"
    panel["novel_reference_assets"][0]["image_id"] = "official-future"
    assert client.post(url, json={"storyboard": board}).status_code == 422
    panel.pop("novel_reference_assets")
    panel["source_refs"] = [{**cut, "start": 1}]
    assert client.post(url, json={"storyboard": board}).status_code == 422

    panel["source_refs"] = [cut]
    attachments = {"interior.png": png("white"), "lead.png": png("black"), "book.png": png("blue")}
    requests = []

    async def generate(**kwargs):
        requests.append(kwargs)
        return SimpleNamespace(image_data=png("red"), meta={})

    monkeypatch.setattr(render_agent, "get_image_backend", lambda **kw: SimpleNamespace(generate=generate))
    monkeypatch.setattr(
        novel_render, "resolve_role_config", lambda role: SimpleNamespace(provider_key="test", model="test"),
    )
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda bucket, key: attachments[key])
    def upload(bucket, key, data, *args, **kwargs):
        attachments[key] = data

    monkeypatch.setattr(storage_service, "upload_file", upload)

    with Session(engine, expire_on_commit=False) as db:
        episode = db.get(Episode, "next")
        adapter = AsyncSessionAdapter(db)
        render = render_agent.RenderAgent(adapter, episode, "full", "fake", None, "1024x1024")
        asyncio.run(render.run(board))
        assert requests[0]["prompt"] == preview["pages"][0]["prompt"]
        assert [data for data, _ in requests[0]["reference_images"]][:2] == [
            attachments["lead.png"], attachments["interior.png"],
        ]
        assert len(requests[0]["reference_images"]) == 3
        asyncio.run(render.run(board))
        assert len(requests) == 1
        asyncio.run(episode_layout.run_layout(adapter, None, "layout", episode.id, None, trigger_writeback=False,
                                              storyboard=board))
        handoff = db.scalar(select(EpisodeMemory).where(
            EpisodeMemory.episode_id == episode.id, EpisodeMemory.type == "layout_result",
        )).content["handoff"]
        assert handoff == {
            "reading_direction": "ltr", "panels": [{"scene": "The door is open.", "items": ["lantern"]}],
        }

        async def repair(asset_id):
            return await render_agent.render_single_panel(
                adapter, episode, board, "repair", "p1", image_backend_name="fake",
                reference_asset_ids=[asset_id],
            )

        asyncio.run(repair("novel-lead"))
        assert requests[1]["prompt"] == preview["panels"][0]["prompt"]
        assert [data for data, _ in requests[1]["reference_images"]] == [
            attachments["lead.png"], attachments["interior.png"],
        ]
        with pytest.raises(ValueError, match="不属于此续画方案"):
            asyncio.run(repair("manga-lead"))
        assert db.get(AssetImage, "official-current").meta["manual_primary"] is True
    assert len(requests) == 2


@pytest.mark.asyncio
async def test_first_script_page_receives_the_handoff_and_only_page_passage(monkeypatch):
    @asynccontextmanager
    async def client():
        yield object()

    async def reply(_client, *, messages, **_):
        payload = json.loads(messages[1]["content"])
        if "passage" in payload:
            return json.dumps({
                "page_kind": "action", "change": "He enters.", "leave_off_page": "The earlier knock.",
                "panels": [{"shot": "His hand opens the door.", "lines": []}],
            })
        return json.dumps({
            "layout": "splash", "panels": [{
                "panel_id": payload["page_script"]["panels"][0]["panel_id"],
                "scene": "Door opens", "prompt": "Hand opens a door", "source_numbers": [1], "visible_asset_numbers": [],
            }],
        })

    complete = AsyncMock(side_effect=reply)
    monkeypatch.setattr(novel_storyboard, "_create_completion_text", complete)
    monkeypatch.setattr(novel_storyboard, "get_raw_openai_client", client)
    monkeypatch.setattr(novel_storyboard, "get_active_llm_config", lambda _: SimpleNamespace(
        model="test", max_tokens=4096, provider_key="openai",
    ))
    spec = {"episode_id": "episode", "title": "Handoff", "synopsis": "The door hides a secret from chapter four."}
    sibling = {"episode_id": "episode-2", "title": "Next installment"}
    evidence = {
        "evidence": "Outside the door, he knocked.", "first_action": "He opens the door.",
        "adopted_ending": [{"scene": "He holds a lantern."}], "reading_direction": "ltr",
    }
    plan = {
        "episodes": [spec, sibling], "pages_per_episode": 2, "assets": [], "visual_profile": {},
        "continuation": evidence,
    }
    paragraph = SimpleNamespace(chapter_id="novel-chapter", number=17)
    page = await novel_storyboard.draw_script_page(
        SimpleNamespace(id="episode", project_id="comic"), SimpleNamespace(id="run"),
        spec, plan, [(paragraph, "He knocked and then opened the door.")], 1, {}, "en",
    )
    messages = complete.await_args.kwargs["messages"]
    prompt = json.loads(messages[1]["content"])
    assert prompt["manga_handoff"] == {
        "established_state": evidence["evidence"], "first_unadapted_action": evidence["first_action"],
        "adopted_parent_ending": evidence["adopted_ending"],
    }
    assert "omit the already drawn portion" in messages[0]["content"]
    assert "left-to-right reading order" in messages[0]["content"]
    assert "chapter four" not in messages[1]["content"]
    script_message = complete.await_args_list[0].kwargs["messages"][1]["content"]
    script_input = json.loads(script_message)
    assert script_input["manga_handoff"] == prompt["manga_handoff"]
    assert "chapter four" not in script_message
    assert script_input["passage"] == prompt["source_endpoint"] == "He knocked and then opened the door."
    assert prompt["source_paragraphs"] == [{"number": 1, "text": "He knocked and then opened the door."}]
    assert page["panels"][0]["source_refs"] == [{"chapter_id": "novel-chapter", "start": 17, "end": 17}]

    for later_spec, page_number in [(spec, 2), (sibling, 1)]:
        await novel_storyboard.draw_script_page(
            SimpleNamespace(id=later_spec["episode_id"], project_id="comic"), SimpleNamespace(id="run"),
            later_spec, plan, [(paragraph, "He walked inside.")], page_number, {}, "en",
        )
        for call in complete.await_args_list[-2:]:
            assert "manga_handoff" not in json.loads(call.kwargs["messages"][1]["content"])


def test_forked_history_resolves_original_plan_and_captures_published_parent(novel_app):  # noqa: F811
    _, engine = novel_app
    src = {"chapter_id": "chapter", "start": 1, "end": 1}
    with Session(engine, expire_on_commit=False) as db:
        db.add(NovelSeries(id="overlord", title="The novel"))
        db.add(NovelVolume(id="volume", series_id="overlord", title="Book", number=1, source_hash="book"))
        db.add(NovelChapter(id="chapter", volume_id="volume", number=1, title="Ch"))
        for bid in ("official", "ai", "fork", "second-fork"):
            db.add(Branch(id=bid, project_id="overlord", name=bid, is_default=bid == "official"))
        db.add_all([
            Episode(id="official-end", project_id="overlord", branch_id="official", number=12, source="import_local"),
            Episode(id="published", project_id="overlord", branch_id="ai", number=13,
                    source="novel", status="published"),
            Episode(id="copy", project_id="overlord", branch_id="fork", number=13, source="novel",
                    parent_episode_id="published", status="published"),
            Episode(id="copy2", project_id="overlord", branch_id="second-fork", number=13, source="novel",
                    parent_episode_id="copy", status="published"),
            Episode(id="not-copy", project_id="overlord", branch_id="second-fork", number=14, source="novel",
                    parent_episode_id="copy2"),
            EpisodePage(id="official-pg", episode_id="official-end", page_index=0, image_path="official.png"),
        ])
        original = {"episode_id": "published", "sources": [src]}
        db.add(NovelAdaptation(id="prior-plan", project_id="overlord", payload={
            "episodes": [original], "continuation": {"series_id": "overlord", "branch_id": "ai"},
        }))
        for eid in ("published", "copy", "copy2", "not-copy"):
            db.add(NovelContinuationEpisode(episode_id=eid, series_id="overlord", plan_id="prior-plan"))
        ending = storyboard_ending({
            "reading_direction": "ltr",
            "pages": [{"panels": [{"scene": "Lantern in hand", "items": ["lantern"]}]}],
        })
        db.add(EpisodeMemory(id="adopted-layout", episode_id="copy2", type="layout_result", content={
            "pages": [{"image_path": "adopted-end.png", "page_number": 7}], "handoff": ending,
        }))
        db.add(EpisodeMemory(episode_id="copy2", type="storyboard_json", content={
            "reading_direction": "rtl", "pages": [{"panels": [{"scene": "A later edit never published."}]}],
        }))
        db.commit()

        adapter = AsyncSessionAdapter(db)
        context = asyncio.run(episode_continuation_art(adapter, db.get(Episode, "copy2")))
        assert context.spec == original
        with pytest.raises(ValueError, match="找不到该话的续画方案"):
            asyncio.run(episode_continuation_art(adapter, db.get(Episode, "not-copy")))

        plan = asyncio.run(freeze_continuation_art(adapter, "overlord", {
            "episodes": [{"sources": [src]}], "assets": [],
            "continuation": {
                "series_id": "overlord", "base_episode_id": "official-end", "parent_episode_id": "copy2",
            },
        }))
        link = plan["continuation"]
        assert link["adopted_ending"] == [{"scene": "Lantern in hand", "items": ["lantern"]}]
        assert link["reading_direction"] == "ltr"
        assert [(ref["image_path"], ref["ending"]) for ref in link["page_references"]] == [
            ("official.png", False), ("adopted-end.png", True),
        ]
