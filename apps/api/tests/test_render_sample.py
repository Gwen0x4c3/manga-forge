"""A page sample is private to its run until an identical full render adopts it."""

import asyncio
from types import SimpleNamespace

from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generation_run import GenerationRun
from app.routers import generation
from app.services import generation_service, novel_render, render_agent, storage_service
from fastapi.testclient import TestClient
from sqlalchemy import inspect
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter, novel_app  # noqa: F401
from test_page_render import png

from workers.tasks.render import _render_episode_with_db


def test_continuation_render_refreshes_links_after_saving_script(novel_app, monkeypatch):  # noqa: F811
    _, engine = novel_app

    async def render(db, episode, *args):
        assert "continuation_plan_id" not in inspect(episode).expired_attributes
        assert episode.continuation_plan_id is None
        return {"total": 1, "rendered": ["one"], "agent_rendered": [], "fallback_rendered": ["one"], "trace": []}

    monkeypatch.setattr(render_agent, "run_render_agent", render)
    with Session(engine, expire_on_commit=False) as db:
        db.add(Branch(id="fork", project_id="overlord", name="IF"))
        db.add(Episode(id="next", project_id="overlord", branch_id="fork", number=2, status="draft"))
        db.add(GenerationRun(id="draw", episode_id="next", stage="render"))
        db.commit()
        episode = db.get(Episode, "next")
        episode.status = "scripted"
        db.commit()
        assert "continuation_plan_id" in inspect(episode).expired_attributes
        asyncio.run(_render_episode_with_db(
            AsyncSessionAdapter(db), None, "draw", "next", None, None, "1024x1024",
            storyboard={"pages": [{"panels": [{"panel_id": "one"}]}]},
        ))
        assert episode.status == "rendered"


def test_sample_page_is_isolated_and_full_render_adopts_only_matching_art(novel_app, monkeypatch):  # noqa: F811
    api, engine = novel_app
    api.include_router(generation.router, prefix="/api/v1/generation")
    panels = [
        {"panel_id": "one", "prompt": "First page"},
        {"panel_id": "two", "prompt": "Second page"},
        {"panel_id": "three", "prompt": "Third page"},
    ]
    board = {
        "pages": [{"layout": "splash", "panels": [panel]} for panel in panels],
        "novel_assets": [], "novel_visual_profile": {}, "reading_direction": "rtl",
    }
    with Session(engine) as db:
        db.add_all([
            Branch(id="main", project_id="overlord", name="Main", is_default=True),
            Episode(id="episode", project_id="overlord", branch_id="main", number=1, source="novel", status="scripted"),
            EpisodeMemory(id="first-board", episode_id="episode", type="storyboard_json", content=board),
        ])
        db.commit()
    requests = []
    objects = {}
    dispatched = []

    async def generate(**kwargs):
        requests.append(kwargs)
        return SimpleNamespace(image_data=png("red"), meta={})

    def upload(bucket, key, data, *args, **kwargs):
        objects[key] = data

    def dispatch(name, *args):
        dispatched.append((name, *args))
        return SimpleNamespace(id=args[0])

    monkeypatch.setattr(storage_service, "upload_file", upload)
    monkeypatch.setattr(generation, "_dispatch_task", dispatch)
    monkeypatch.setattr(render_agent, "get_image_backend", lambda **_: SimpleNamespace(generate=generate))
    binding = SimpleNamespace(provider_key="test", model="test")
    monkeypatch.setattr(novel_render, "resolve_role_config", lambda _: binding)
    monkeypatch.setattr(generation, "resolve_role_config", lambda _: binding)

    client = TestClient(api)
    root = "/api/v1/generation"
    sample_url = f"{root}/episodes/episode/render-sample"

    def run_dispatched():
        name, run_id, episode_id, backend, model, size = dispatched.pop(0)
        assert name == "workers.tasks.render.render_episode"
        with Session(engine, expire_on_commit=False) as db:
            return asyncio.run(_render_episode_with_db(
                AsyncSessionAdapter(db), None, run_id, episode_id, backend, model, size,
            ))

    def sample(page):
        response = client.post(sample_url, json={"storyboard_memory_id": "first-board", "page_number": page})
        assert response.status_code == 200, response.text
        return response.json()["run_id"]

    assert client.post(sample_url, json={"storyboard_memory_id": "stale", "page_number": 1}).status_code == 409
    assert client.post(sample_url, json={"storyboard_memory_id": "first-board", "page_number": 4}).status_code == 422

    second_page_run = sample(2)
    queued = client.get(f"{root}/runs/{second_page_run}").json()
    assert queued["params"]["storyboard_memory_id"] == "first-board"
    assert queued["params"]["sample_page_number"] == 2
    assert client.post(sample_url, json={"storyboard_memory_id": "first-board", "page_number": 3}).status_code == 409
    sample_result = run_dispatched()
    assert list(sample_result["rendered"]) == ["two"]
    completed = client.get(f"{root}/runs/{second_page_run}").json()
    assert completed["status"] == "succeeded"
    assert completed["params"]["sample_page_image_path"] in objects
    assert "sample_panel_images" not in completed["params"]
    assert "Second page" in requests[0]["prompt"]
    with Session(engine) as db:
        assert db.get(Episode, "episode").status == "scripted"
        assert asyncio.run(generation_service.get_generated_images(AsyncSessionAdapter(db), "episode")) == []

    third_page_run = sample(3)
    run_dispatched()
    panels[2]["prompt"] = "The third page has changed"
    with Session(engine, expire_on_commit=False) as db:
        new_board = asyncio.run(generation_service.save_storyboard(AsyncSessionAdapter(db), "episode", board))
        new_id = new_board.id
    response = client.post(f"{root}/render", json={"episode_id": "episode", "storyboard_memory_id": new_id})
    assert response.status_code == 200, response.text
    full_result = run_dispatched()
    assert full_result["adopted_sample_pages"] == 1
    assert full_result["page_image_requests"] == 2
    assert "First page" in requests[2]["prompt"]
    assert "The third page has changed" in requests[3]["prompt"]
    assert len(requests) == 4
    with Session(engine) as db:
        receipt2 = db.get(GenerationRun, second_page_run).params
        receipt3 = db.get(GenerationRun, third_page_run).params
        selected = asyncio.run(generation_service.get_generated_images(AsyncSessionAdapter(db), "episode"))
        images = {image.panel_id: image for image in selected}
        assert set(images) == {"one", "two", "three"}
        assert images["two"].meta["page_art_path"] == receipt2["sample_page_image_path"]
        assert images["three"].meta["page_art_path"] != receipt3["sample_page_image_path"]
        assert db.get(Episode, "episode").status == "rendered"
