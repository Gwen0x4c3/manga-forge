import io
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from test_novel_source import AsyncSessionAdapter

from app.database import Base
from app.dependencies import get_db
from app.middleware.response_wrapper import ResponseWrapperMiddleware
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.project import Project
from app.routers import assets, novel_adaptation
from app.services import asset_service, generation_service, novel_render, render_agent, storage_service
from app.services.novel_adaptation import add_named_characters


def png(color):
    buffer = io.BytesIO()
    Image.new("RGB", (16, 16), color).save(buffer, "PNG")
    return buffer.getvalue()


@pytest.fixture
def database(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    objects = {}
    monkeypatch.setattr(storage_service, "upload_file", lambda _, key, data, *a, **kw: objects.update({key: data}))
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda _, key: objects.get(key))
    with Session(engine, expire_on_commit=False) as session:
        yield AsyncSessionAdapter(session)
    engine.dispose()


@pytest.mark.asyncio
async def test_free_continuation_keeps_pinned_source_art_in_a_crowded_panel(database, monkeypatch):
    from app.services.understanding_service import _ensure_project_style_asset

    project = Project(id="comic", title="Two timelines", canon_rules={"story_bible": {"art_style": "generated draft"}})
    source = Asset(id="z-style", project_id=project.id, type="style", name="Source", description="Fine ink")
    auto = Asset(id="a-style", project_id=project.id, type="style", name="Previous draft")
    boy = Asset(id="boy", project_id=project.id, type="character", name="Hero")
    database.add_all([project, source, auto, boy])
    await database.commit()
    style = await asset_service.upload_asset_image(database, source, png("grey"), "source.png", set_primary=True)
    face = await asset_service.upload_asset_image(database, boy, png("white"), "hero.png", set_primary=True)
    await asset_service.upload_asset_image(database, auto, png("red"), "old.png")
    monkeypatch.setattr(render_agent, "get_image_backend", lambda **kwargs: Mock())
    monkeypatch.setattr(render_agent, "MAX_REFERENCES_PER_PANEL", 2)
    agent = render_agent.RenderAgent(database, SimpleNamespace(project_id=project.id, number=2), "run", None, None, None)
    await agent._load_style_context()
    assert agent.style_pinned and agent.art_style == "Fine ink"
    _, refs, context, _, labels = await agent._reference_context("2-1", [boy.id, auto.id, source.id])
    assert context["reference_image_ids"] == [style.id, face.id]
    assert "palette" in labels[0] and len(refs) == 2
    agent.backend = SimpleNamespace()
    page = {"panels": [{"panel_id": "2-1"}]}
    assert await agent._page_signature(page, "rtl", [source.id, boy.id, auto.id]) == (
        await agent._page_signature(page, "rtl", [source.id, boy.id])
    )
    # A later interpretation cannot rewrite the directions for a pinned original.
    await database.delete(auto)
    await database.commit()
    await _ensure_project_style_asset(database, project.id, "later", "Warm rendered art in the next episode.", {})
    assert source.description == "Fine ink"
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda *args: None)
    with pytest.raises(ValueError, match="Source"):
        await agent._reference_context("2-1", [boy.id])


def test_agent_upload_provenance_and_replace_primary(database):
    database.session.add(Project(id="project", title="Example", language="en"))
    database.session.commit()
    app = FastAPI()
    app.include_router(assets.router, prefix="/api/v1/projects")
    app.dependency_overrides[get_db] = lambda: database
    with TestClient(app) as client:
        root = "/api/v1/projects"
        created = client.post(f"{root}/project/assets", json={"type": "character", "name": "Mira"})
        assert created.status_code == 201
        asset_id = created.json()["id"]
        images_url = f"{root}/assets/{asset_id}/images"
        missing_url = f"{root}/project/assets?type=character&missing_reference=true"
        thumbnail = client.post(images_url, data={"kind": "thumbnail"}, files={"file": ("face.png", png("grey"))})
        assert thumbnail.status_code == 201
        assert client.get(missing_url).json()["total"] == 1
        response = client.post(
            images_url,
            data={"set_primary": "true", "source_url": "https://example.org/character", "source_note": "Sheet"},
            files={"file": ("a.png", png("red"))},
        )
        assert response.status_code == 201
        first = response.json()
        assert first["meta"]["source_url"] == "https://example.org/character"
        assert first["meta"]["source_note"] == "Sheet"
        assert first["meta"]["manual_primary"]
        assert client.get(missing_url).json()["total"] == 0
        second = client.post(
            images_url, data={"set_primary": "true"}, files={"file": ("b.png", png("blue"))}
        ).json()
        items = client.get(images_url).json()["items"]
        assert [item["id"] for item in items] == [second["id"], first["id"], thumbnail.json()["id"]]
        assert items[0]["meta"]["manual_primary"] and not items[1]["meta"]["manual_primary"]
        assert client.get(f"{root}/assets/{asset_id}").json()["preview_image_path"] == second["image_path"]
        assert client.post(images_url, files={"file": ("fake.png", b"<html>not an image</html>")}).status_code == 400
        restored = client.post(f"{root}/asset-images/{first['id']}/set-primary")
        assert restored.json()["meta"]["manual_primary"]


def test_curated_assets_in_new_plans_use_current_design_and_selected_source(database):
    database.session.add_all(
        [
            Project(id="project", title="Example", language="en"),
            NovelSeries(id="project", title="Example"),
            NovelVolume(id="volume", series_id="project", number=1, title="Volume", source_hash="test"),
            Asset(id="mira", project_id="project", type="character", name="Mira"),
            NovelChapter(
                id="chapter", volume_id="volume", number=1, title="Chapter", analysis_status="completed",
                analysis={
                    "findings": [{
                        "asset_id": "mira", "name": "Mira", "kind": "character",
                        "description": "Original profile", "paragraph_numbers": [1],
                    }],
                },
            ),
            NovelParagraph(chapter_id="chapter", number=1, text="Mira pulls on the blue coat."),
            NovelParagraph(chapter_id="chapter", number=2, text="She buttons it and hurries outside."),
        ]
    )
    database.session.commit()
    app = FastAPI()
    app.add_middleware(ResponseWrapperMiddleware)
    app.include_router(assets.router, prefix="/api/v1/projects")
    app.include_router(novel_adaptation.router, prefix="/api/v1/novels")
    app.dependency_overrides[get_db] = lambda: database
    plans = "/api/v1/novels/series/project/plans"
    request = {"chapter_ids": ["chapter"], "episode_count": 1, "pages_per_episode": 1}
    with TestClient(app) as client:
        previous = client.post(plans, json=request).json()["data"]
        assert previous["assets"][0]["description"] == "Original profile"
        assert client.put(
            "/api/v1/projects/assets/mira",
            json={"name": "Lookout Mira", "description": "Braided hair", "tags": {"visual_tags": ["silver eyes"]}},
        ).status_code == 200
        coat = client.post(
            "/api/v1/projects/project/assets",
            json={
                "type": "outfit", "name": "Scout coat", "description": "Blue with brass buttons",
                "parent_asset_id": "mira",
                "tags": {"novel_source_appearances": {"chapter": [2, 1, 2, 999, True], "another-chapter": [1]},
                         "novel_lock_design": True},
            },
        ).json()["data"]
        assert coat["parent_asset_id"] == "mira"
        assert client.post(
            "/api/v1/projects/project/assets",
            json={"type": "item", "name": "Absent key", "tags": {"novel_source_appearances": {"chapter": [999]}}},
        ).status_code == 201
        revised = client.post(plans, json=request).json()["data"]
        assert revised["id"] != previous["id"]
        assert {a["id"] for a in revised["assets"]} == {"mira", coat["id"]}
        mira, revised_coat = revised["assets"]
        assert (mira["name"], mira["description"], mira["visual_tags"]) == (
            "Lookout Mira", "Braided hair", ["silver eyes"],
        )
        assert mira["appearances"] == {"chapter": [1]}
        assert revised_coat["locked"]
        assert revised_coat["appearances"] == {"chapter": [1, 2]}
        assert client.post(plans, json=request).json()["data"]["id"] == revised["id"]


def test_project_characters_are_grounded_in_selected_source_paragraphs():
    selected = {}
    characters = [
        Asset(id="mira", name="Mira", description="Blue coat"),
        Asset(id="mir", name="Mir"),
        Asset(id="luna", name="露娜"),
    ]
    paragraphs = [
        SimpleNamespace(chapter_id="chapter", number=1, text="MIRA opens the door."),
        SimpleNamespace(chapter_id="chapter", number=2, text="她看见露娜开门。"),
    ]
    add_named_characters(selected, characters, paragraphs)
    assert list(selected) == ["mira", "luna"]
    assert selected["mira"]["description"] == "Blue coat"
    assert selected["mira"]["appearances"] == {"chapter": [1]}
    assert selected["luna"]["appearances"] == {"chapter": [2]}


@pytest.mark.asyncio
async def test_manual_primary_overrides_book_illustration_and_invalidates_panel_resume(database, monkeypatch):
    episode = SimpleNamespace(project_id="project", id="episode")
    character = Asset(id="mira", project_id="project", type="character", name="Mira")
    illustration = AssetImage(
        asset_id="mira", kind="reference", image_path="book.png", meta={"source": "novel_illustration"}
    )
    database.add_all([Project(id="project", title="Example", language="en"), character, illustration])
    await database.commit()
    first = await asset_service.upload_asset_image(database, character, png("red"), "red.png", set_primary=True)
    board = {
        "novel_assets": [{"id": "mira", "name": "Mira", "type": "character", "description": "", "locked": False}],
        "novel_visual_profile": {},
    }
    panels = [{"panel_id": "1-1", "prompt": "Mira opens the door", "novel_asset_ids": ["mira"]}]
    backend = SimpleNamespace(generate=AsyncMock(return_value=SimpleNamespace(image_data=b"art", meta={})))
    agent = SimpleNamespace(
        backend=backend, db=database, episode=episode, run_id="run", image_backend_name="test",
        image_model="test", panel_sizes={}, size=(1024, 1024), rendered={}, _compute_panel_sizes=Mock(),
    )
    receipts = []

    async def save_image(*args, **kwargs):
        receipt = SimpleNamespace(**kwargs)
        receipts[:] = [receipt]
        return receipt

    monkeypatch.setattr(
        novel_render, "resolve_role_config", lambda _: SimpleNamespace(provider_key="test", model="test")
    )
    monkeypatch.setattr(generation_service, "save_generated_image", save_image)
    monkeypatch.setattr(generation_service, "get_generated_images", AsyncMock(return_value=receipts))
    await novel_render.render_novel_panels(agent, board, panels)
    assert receipts[0].meta["reference_image_ids"] == [first.id]
    assert receipts[0].meta["source_illustration_image_ids"] == []
    first_signature = receipts[0].meta["novel_signature"]
    await novel_render.render_novel_panels(agent, board, panels, resume=True)
    assert backend.generate.await_count == 1
    second = await asset_service.upload_asset_image(database, character, png("blue"), "blue.png", set_primary=True)
    await novel_render.render_novel_panels(agent, board, panels, resume=True)
    assert backend.generate.await_count == 2
    assert receipts[0].meta["reference_image_ids"] == [second.id]
    assert receipts[0].meta["novel_signature"] != first_signature


@pytest.mark.asyncio
async def test_comic_render_uses_replacement_for_cast_reference(database, monkeypatch):
    episode = SimpleNamespace(project_id="project", id="episode", number=1)
    character = Asset(id="mira", project_id="project", type="character", name="Mira")
    database.add_all([Project(id="project", title="Example", language="en"), character])
    await database.commit()
    await asset_service.upload_asset_image(database, character, png("red"), "red.png", set_primary=True)
    current_bytes = png("blue")
    await asset_service.upload_asset_image(database, character, current_bytes, "blue.png", set_primary=True)
    backend = SimpleNamespace(generate=AsyncMock(return_value=SimpleNamespace(image_data=b"art", meta={}, seed=None)))
    monkeypatch.setattr(render_agent, "get_image_backend", lambda **kw: backend)
    monkeypatch.setattr(generation_service, "save_generated_image", AsyncMock())
    agent = render_agent.RenderAgent(database, episode, "run", "test", "test", "1024x1024")
    assert await agent._generate_panel("1-1", "Mira opens the door", reference_asset_ids=["mira"])
    assert backend.generate.await_args.kwargs["reference_images"] == [(current_bytes, "image/png")]
