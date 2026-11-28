import base64
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from app.database import Base
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.novel import NovelChapter, NovelIllustration, NovelSeries, NovelVolume
from app.models.project import Project
from app.routers.novel_style import router
from app.schemas.novel_adaptation import VisualProfile
from app.services import novel_render, novel_style, storage_service
from app.services.novel_art_direction import art_direction
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from test_novel_source import AsyncSessionAdapter, ModelStub

URL = "/api/v1/novels/series/novel"
ASSESSMENT = {
    "style_preset": "anime_cel",
    "style": "深色轮廓，硬边分层阴影，色块平涂。",
    "tags": ["硬边阴影", "色块平涂", "深色轮廓"],
    "color_mode": "color",
}


def png(color):
    output = BytesIO()
    Image.new("RGB", (1800, 200), color).save(output, format="PNG")
    return output.getvalue()


@pytest.fixture
def setup_style(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([
            Project(id="novel", title="Novel"), Project(id="foreign", title="Other"),
            NovelSeries(id="novel", title="Novel", visual_profile={"style": "手工画风"}),
            NovelSeries(id="foreign", title="Other"),
        ])
        db.commit()

    async def get_test_db():
        with Session(engine, expire_on_commit=False) as db:
            yield AsyncSessionAdapter(db)

    app = FastAPI()
    app.include_router(router, prefix="/api/v1/novels")
    app.dependency_overrides[get_db] = get_test_db
    objects = {}
    monkeypatch.setattr(storage_service, "upload_file", lambda bucket, key, data, mime: objects.update({key: data}))
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda bucket, key: objects.get(key))
    monkeypatch.setattr(novel_style, "ensure_llm_configured", lambda role: None)
    monkeypatch.setattr(
        novel_style, "get_active_llm_config",
        lambda role: SimpleNamespace(model="vision", max_tokens=4096, provider_key="openai"),
    )
    monkeypatch.setattr(novel_style, "get_raw_openai_client", lambda role: ModelStub([ASSESSMENT]))
    yield app, engine, objects
    engine.dispose()


async def upload(client, url, filename, color):
    response = await client.post(f"{url}/style-references", files={"file": (filename, png(color), "image/png")})
    assert response.status_code == 201
    return response.json()


@pytest.mark.asyncio
async def test_uploaded_styles_are_deduplicated_ordered_and_scoped(setup_style, monkeypatch):
    app, engine, _ = setup_style
    provider = ModelStub([ASSESSMENT, {**ASSESSMENT, "tags": [100]}])
    monkeypatch.setattr(novel_style, "get_raw_openai_client", lambda role: provider)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        red = await upload(client, URL, "../red.png", "red")
        blue = await upload(client, URL, "blue.png", "blue")
        assert red["filename"] == "red.png"
        assert red["source"] == "upload"
        assert red["image_url"].startswith("/api/v1/storage/")
        assert await upload(client, URL, "duplicate.png", "red") == red
        assert {entry["id"] for entry in (await client.get(f"{URL}/style-references")).json()} == {
            red["id"], blue["id"],
        }
        foreign = await upload(client, "/api/v1/novels/series/foreign", "red.png", "red")
        assert foreign["id"] != red["id"]
        rejected = await client.post(f"{URL}/style-analysis", json={"reference_ids": [foreign["id"]]})
        assert rejected.status_code == 422
        assert not provider.requests
        refs = {"reference_ids": [blue["id"], red["id"]]}
        result = await client.post(f"{URL}/style-analysis", json=refs)
        assert result.status_code == 200
        assert result.json() == {**ASSESSMENT, **refs}
        images = provider.requests[0]["messages"][1]["content"][1:]
        for part, channel in zip(images, [2, 0], strict=True):
            url = part["image_url"]["url"]
            assert url.startswith("data:image/jpeg;base64,")
            with Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))) as photo:
                assert max(photo.size) == 1536
                assert photo.getpixel((0, 0))[channel] > 245
        assert (await client.post(f"{URL}/style-analysis", json=refs)).status_code == 502
        assert (await client.post(
            f"{URL}/style-references", files={"file": ("fake.png", b"not an image", "image/png")},
        )).status_code == 422
    with Session(engine) as db:
        assert db.get(NovelSeries, "novel").visual_profile == {"style": "手工画风"}


@pytest.mark.asyncio
async def test_book_style_defaults_prefer_distinct_chapters_and_use_cover_as_fallback(setup_style):
    app, engine, objects = setup_style
    with Session(engine) as db:
        db.add(NovelVolume(id="volume", series_id="novel", number=1, title="Book", source_hash="1"))
        db.add_all([
            NovelChapter(id="chapter-1", volume_id="volume", number=1, title="One"),
            NovelChapter(id="chapter-2", volume_id="volume", number=2, title="Two"),
        ])
        for ident, chapter, pos, role, color in [
            ("cover", "chapter-1", 1, "cover", "green"),
            ("red", "chapter-1", 2, "illustration", "red"),
            ("blue", "chapter-2", 1, "illustration", "blue"),
            ("red-copy", "chapter-2", 2, "illustration", "red"),
        ]:
            objects[ident] = png(color)
            db.add(NovelIllustration(
                id=ident, chapter_id=chapter, position=pos, filename=f"{ident}.png",
                object_key=ident, digest=color, mime_type="image/png", role=role,
            ))
        db.commit()

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        listed = (await client.get(f"{URL}/style-references")).json()
        assert [(ref["id"], ref["source"]) for ref in listed] == [
            ("red", "book"), ("blue", "book"), ("cover", "book"),
        ]
        result = await client.post(f"{URL}/style-analysis", json={"reference_ids": []})
        assert result.status_code == 200
        assert result.json()["reference_ids"] == ["red", "blue", "cover"]


def test_new_books_default_to_full_color_and_old_books_keep_their_art_direction():
    default = VisualProfile.from_saved({})
    assert (default.style_preset, default.color_mode) == ("anime_cel", "color")
    assert "cel-shaded" in art_direction(default.model_dump())
    assert "Full color" in art_direction(default.model_dump())
    saved = VisualProfile.from_saved({"style": "铅笔素描"})
    assert (saved.style_preset, saved.color_mode) == ("custom", "monochrome")
    assert "铅笔素描" in art_direction(saved.model_dump())
    assert "Black-and-white" in art_direction(saved.model_dump())
    assert "promotional illustration" in art_direction({"style_preset": "anime_key_visual"})


@pytest.mark.asyncio
async def test_design_and_panel_receive_style_bytes_in_their_distinct_roles(setup_style, monkeypatch):
    app, engine, _ = setup_style
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        red = await upload(client, URL, "red.png", "red")
        blue = await upload(client, URL, "blue.png", "blue")
    board = {
        "novel_assets": [
            {"id": "hero", "name": "Hero", "type": "character", "description": "Blue hat", "locked": True}
        ],
        "novel_visual_profile": {"style_preset": "anime_cel", "style_reference_ids": [red["id"]]},
    }
    panel = {"panel_id": "1-1", "prompt": "Hero walks", "novel_asset_ids": ["hero"]}
    backend = SimpleNamespace(generate=AsyncMock(return_value=SimpleNamespace(image_data=b"drawn art", meta={})))
    binding = SimpleNamespace(provider_key="test", model="test")
    monkeypatch.setattr(novel_render, "resolve_role_config", lambda _: binding)
    receipts = []

    async def save_image(*args, **kwargs):
        receipts[:] = [SimpleNamespace(**kwargs)]
        return receipts[0]

    monkeypatch.setattr(novel_render.generation_service, "save_generated_image", save_image)
    monkeypatch.setattr(novel_render.generation_service, "get_generated_images", AsyncMock(return_value=receipts))
    with Session(engine, expire_on_commit=False) as session:
        session.add(Asset(id="hero", project_id="novel", name="Hero", type="character"))
        session.commit()
        agent = SimpleNamespace(
            db=AsyncSessionAdapter(session), episode=SimpleNamespace(project_id="novel", id="episode"),
            backend=backend, run_id="run", image_backend_name="test", image_model="test",
            _compute_panel_sizes=Mock(), panel_sizes={}, size=(512, 512), rendered={},
        )
        await novel_render.render_novel_panels(agent, board, [panel])
        design, draw = [c.kwargs for c in backend.generate.await_args_list]
        style = (png("red"), "image/png")
        assert design["reference_images"] == [style]
        assert draw["reference_images"] == [(b"drawn art", "image/png"), style]
        assert "Style reference image(s) 1" in design["prompt"]
        assert "Image 1: character reference for Hero" in draw["prompt"]
        assert "Style reference image(s) 2" in draw["prompt"]
        assert design["context"]["require_reference_images"] and draw["context"]["require_reference_images"]
        assert receipts[0].meta["style_reference_ids"] == [red["id"]]
        assert len(receipts[0].meta["reference_image_ids"]) == 1
        await novel_render.render_novel_panels(agent, board, [panel], resume=True)
        assert backend.generate.await_count == 2
        board["novel_visual_profile"]["style_reference_ids"] = [blue["id"]]
        await novel_render.render_novel_panels(agent, board, [panel], resume=True)
        assert backend.generate.await_count == 4
        assert backend.generate.await_args.kwargs["reference_images"][1] == (png("blue"), "image/png")
