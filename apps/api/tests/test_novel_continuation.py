"""Normal API -> worker -> published page across two independent works."""

import asyncio
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.episode_page import EpisodePage
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.project import Project
from app.routers import generation, novel_adaptation, novel_continuation, novel_render
from app.services import novel_storyboard, render_agent, storage_service
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter, novel_app  # noqa: F401
from test_page_render import png

from workers.tasks.novel_adaptation import produce_with_db


def test_two_projects_from_range_selection_to_published_page(novel_app, monkeypatch):  # noqa: F811
    api, engine = novel_app
    for module in [novel_adaptation, novel_continuation, novel_render]:
        api.include_router(module.router, prefix="/novels")
    api.include_router(generation.router, prefix="/generation")
    client = TestClient(api)
    with Session(engine) as db:
        db.add_all([
            Project(id="manga", title="漫画版"),
            Branch(id="original", project_id="manga", is_default=True, name="原著"),
            Episode(id="base", project_id="manga", branch_id="original", number=9, source="import_local"),
            EpisodePage(episode_id="base", page_index=0, image_path="last.png"),
            NovelSeries(id="overlord", title="小说版"),  # project created by the fixture
            NovelVolume(id="vol", series_id="overlord", number=1, title="卷一", source_hash="test"),
            NovelChapter(id="ch", volume_id="vol", number=1, title="归来", analysis_status="completed"),
        ])
        for number, phrase in enumerate(["敲门。", "开门。", "信封露出。", "关上门。"], 1):
            db.add(NovelParagraph(chapter_id="ch", number=number, text=phrase))
        db.commit()

    objects = {"last.png": png("blue")}
    backend = SimpleNamespace(generate=AsyncMock(return_value=SimpleNamespace(image_data=png("red"), meta={})))
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda bucket, key: objects.get(key))
    def upload(bucket, key, data, *args, **kwargs):
        objects[key] = data

    monkeypatch.setattr(storage_service, "upload_file", upload)
    monkeypatch.setattr(render_agent, "get_image_backend", lambda **kw: backend)
    monkeypatch.setattr("app.services.novel_render.resolve_role_config",
                        lambda role: SimpleNamespace(provider_key="test", model="test"))
    monkeypatch.setattr("app.routers.generation.celery_client.send_task", Mock())
    monkeypatch.setattr(novel_adaptation, "ensure_llm_configured", lambda: None)
    monkeypatch.setattr("app.core.llm.get_active_model", lambda role: "test")

    async def storyboard(episode, run, spec, plan, group, page_idx, previous, language, **kwargs):
        assert episode.project_id == "manga" and plan["continuation"]["series_id"] == "overlord"
        assert {p.number for p, _ in group} == {2, 4}
        assert language == "zh-CN"
        return {"page_number": 1, "layout": "splash", "panels": [{
            "panel_id": "1-1", "prompt": "Open the door", "scene": "归来", "novel_asset_ids": [],
            "dialogue": [{"speaker": "来客", "text": "我回来了。"}], "source_refs": spec["sources"],
        }]}

    monkeypatch.setattr(novel_storyboard, "draw_script_page", storyboard)
    base = "/novels/episodes/base/continuation"
    assert client.get(base).json()["source_series_id"] is None
    selection = {"series_id": "overlord", "chapter_id": "ch", "start": 2, "end_chapter_id": "ch",
                 "skip_ranges": [{"chapter_id": "ch", "start": 3, "end": 3}], "first_action": "开门",
                 "episode_count": 1, "pages_per_episode": 1}
    assert client.post(base + "/plans", json={**selection, "start": 100}).status_code == 422
    plan = client.post(base + "/plans", json=selection).json()
    assert plan["visual_profile"]["follow_manga_style"] is True
    assert [r["start"] for r in plan["limits"]] == [2, 4]
    assert client.post(base + "/plans", json=selection).json()["id"] == plan["id"]
    assert client.get(base).json()["source_series_id"] == "overlord"
    gen = f"/novels/series/manga/plans/{plan['id']}/episodes/0/generate"
    first = client.post(gen).json()
    assert client.post(gen).json()["run_id"] == first["run_id"]
    eid = first["episode_id"]

    def worker(run_id):
        with Session(engine, expire_on_commit=False) as db:
            asyncio.run(produce_with_db(AsyncSessionAdapter(db), run_id))
            assert db.get(GenerationRun, run_id).status == "succeeded"

    worker(first["run_id"])
    assert client.get(f"/novels/episodes/{eid}/continuation/sources").json() == plan["limits"]
    assert backend.generate.await_count == 0
    preview = client.post(f"/novels/episodes/{eid}/render-preview", json={})
    assert preview.status_code == 200, preview.text
    assert "Keep monochrome artwork monochrome" in preview.text
    assert "Full color throughout" not in preview.text
    with Session(engine) as db:
        board = db.scalar(select(EpisodeMemory).where(EpisodeMemory.episode_id == eid,
                                                      EpisodeMemory.type == "storyboard_json"))
        outside = deepcopy(board.content)
        outside["pages"][0]["panels"][0]["source_refs"] = [{"chapter_id": "ch", "start": 3, "end": 3}]
        confirm = gen + "?render=true&storyboard_memory_id=" + board.id
    invalid_edit = client.put(f"/generation/episodes/{eid}/storyboard", json={"storyboard": outside})
    assert invalid_edit.status_code == 422, invalid_edit.text
    render = client.post(confirm).json()
    worker(render["run_id"])
    assert backend.generate.await_count == 1
    exported = client.get(f"/generation/episodes/{eid}/export?format=cbz")
    assert exported.status_code == 200 and "_ai_continuation" in exported.headers["content-disposition"]
    assert client.post(confirm).json()["status"] == "succeeded"
    assert client.get(f"/novels/episodes/{eid}/continuation").json()["previous_end"]["end"] == 4
    with Session(engine) as db:
        out = db.get(Episode, eid)
        assert out.status == "published" and out.parent_episode_id == "base" and out.number == 10
        assert out.branch_id != "original" and out.source_series_id == "overlord"
        assert db.get(Project, "manga").workspace_kind == "manga"
        assert db.get(Episode, "base").status == "imported"
        layout = db.scalar(select(EpisodeMemory).where(EpisodeMemory.episode_id == eid,
                                                       EpisodeMemory.type == "layout_result"))
        assert objects[layout.content["pages"][0]["image_path"]].startswith(b"\x89PNG")

        db.add(Episode(id="official-next", project_id="manga", branch_id="original", number=10, source="import_local"))
        db.commit()
        official_next = db.get(Episode, "official-next")
        for number, overlaps in [(2, True), (3, False), (4, True)]:
            assert asyncio.run(novel_continuation.published_overlap(
                AsyncSessionAdapter(db), official_next, "overlord", {"chapter_id": "ch", "paragraph": number},
            )) is overlaps

    # Both previews intend to append to the same published episode. The second generated path forks.
    child_url = f"/novels/episodes/{eid}/continuation/plans"
    alternatives = [client.post(child_url, json={**selection, "first_action": action}).json()
                    for action in ("镜头从屋内开始", "镜头从楼道开始")]
    assert alternatives[0]["continuation"]["branch_id"] == alternatives[1]["continuation"]["branch_id"]
    children = [client.post(f"/novels/series/manga/plans/{alt['id']}/episodes/0/generate").json()["episode_id"]
                for alt in alternatives]
    with Session(engine) as db:
        left, right = [db.get(Episode, child_id) for child_id in children]
        assert left.number == right.number == 11 and left.branch_id != right.branch_id
        assert left.parent_episode_id == right.parent_episode_id == eid
        ending = db.scalar(select(NovelParagraph).where(NovelParagraph.chapter_id == "ch", NovelParagraph.number == 4))
        ending.text = "门仍然开着。"
        db.commit()
    rematch = client.post(f"/novels/episodes/{eid}/continuation/match", json={"series_id": "overlord"}).json()
    assert rematch["status"] == "manual" and "修订" in rematch["note"]
