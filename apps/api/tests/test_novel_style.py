import base64
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from app.database import Base
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelIllustration, NovelSeries, NovelVolume
from app.models.project import Project
from app.routers.novel_render import router as render_router
from app.routers.novel_style import router
from app.routers.storage import router as storage_router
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
    app.include_router(render_router, prefix="/api/v1/novels")
    app.include_router(storage_router, prefix="/api/v1/storage")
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


@pytest.mark.parametrize(("mode", "expected"), [("color", "Full color"), ("monochrome", "Black-and-white")])
def test_manga_inking_preserves_the_selected_palette(mode, expected):
    direction = art_direction({"style_preset": "manga_ink", "color_mode": mode})
    assert "Japanese print manga" in direction
    assert expected in direction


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


@pytest.mark.asyncio
async def test_render_preview_matches_confirmed_panel_and_leaves_saved_board_untouched(setup_style, monkeypatch):
    app, engine, objects = setup_style
    endpoint = "/api/v1/novels/episodes/episode/render-preview"
    hero = {"id": "hero", "name": "Hero", "type": "character", "description": "Blue hat", "locked": True}
    item = {"id": "key", "name": "Key", "type": "item", "description": "Made of brass", "locked": True}
    with Session(engine) as db:
        db.add_all([
            Branch(id="main", project_id="novel", name="main"),
            Episode(id="episode", project_id="novel", branch_id="main", number=1, source="novel"),
            Asset(id="hero", project_id="novel", name="Hero", type="character"),
            Asset(id="key", project_id="novel", name="Key", type="item"),
            AssetImage(id="primary", asset_id="hero", kind="reference", image_path="hero-main.png",
                       meta={"manual_primary": True}),
            AssetImage(id="alternate", asset_id="hero", kind="turnaround", image_path="hero-alt.png"),
        ])
        db.commit()
    objects.update({"hero-main.png": b"primary", "hero-alt.png": b"alternate"})

    def get_object(bucket, key):
        response = Mock()
        response.read.return_value = objects[key]
        response.headers = {"Content-Type": "image/png"}
        return response

    monkeypatch.setattr(storage_service, "get_minio_client", lambda: SimpleNamespace(get_object=get_object))
    backend = SimpleNamespace(generate=AsyncMock(return_value=SimpleNamespace(image_data=b"drawn", meta={})))
    monkeypatch.setattr(
        novel_render, "resolve_role_config", lambda _: SimpleNamespace(provider_key="test", model="test"),
    )
    save_image = AsyncMock()
    monkeypatch.setattr(novel_render.generation_service, "save_generated_image", save_image)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        red = await upload(client, URL, "red.png", "red")
        blue = await upload(client, URL, "blue.png", "blue")
        panel = {"panel_id": "1-1", "prompt": "Hero walks", "novel_asset_ids": ["hero", "key"]}
        board = {
            "novel_assets": [hero, item],
            "novel_visual_profile": {"style_reference_ids": [red["id"]]},
            "pages": [{"panels": [panel]}],
        }
        with Session(engine) as db:
            db.add(EpisodeMemory(id="board", episode_id="episode", type="storyboard_json", content=board))
            db.commit()

        saved = await client.post(endpoint, json={})
        assert saved.status_code == 200, saved.text
        automatically_attached = saved.json()["panels"][0]["references"]
        assert [ref["image_id"] for ref in automatically_attached] == ["primary", None, None]
        assert automatically_attached[1]["pending"]
        assert automatically_attached[1]["image_url"] is None

        panel.update(
            prompt="Hero runs",
            negative_prompt="No blur",
            novel_reference_assets=[{"asset_id": "hero", "image_id": "alternate"}],
            novel_style_reference_ids=[blue["id"], red["id"]],
        )
        result = await client.post(endpoint, json={"storyboard": board})
        assert result.status_code == 200, result.text
        preview = result.json()["panels"][0]
        assert preview["prompt"].startswith("Hero runs\nImage 1:")
        assert preview["negative_prompt"] == "No blur"
        page_preview = result.json()["pages"][0]
        assert page_preview["page_number"] == 1
        assert page_preview["boxes"][0]["panel_id"] == panel["panel_id"]
        assert "Hero runs" in page_preview["prompt"]
        assert page_preview["references"] == preview["references"]
        attached = preview["references"]
        assert [ref["kind"] for ref in attached] == ["asset", "style", "style"]
        assert [ref["style_reference_id"] for ref in attached[1:]] == [blue["id"], red["id"]]
        assert attached[0]["image_url"].endswith("/hero-alt.png")
        assert attached[0]["role"] == "identity"
        assert [ref["role"] for ref in automatically_attached] == ["primary", "identity", None]
        for ref, expected in zip(attached, [b"alternate", png("blue"), png("red")], strict=True):
            thumbnail = await client.get(ref["image_url"])
            assert thumbnail.status_code == 200
            assert thumbnail.content == expected
        second_panel = {
            "panel_id": "1-2", "prompt": "Hero stops", "novel_asset_ids": ["hero"],
            "novel_style_reference_ids": [red["id"]],
        }
        multi_panel = {**board, "pages": [{"panels": [panel, second_panel]}]}
        multi_preview = (await client.post(endpoint, json={"storyboard": multi_panel})).json()["pages"][0]
        assert "Hero stops" in multi_preview["prompt"]
        assert len(multi_preview["references"]) == 4
        assert multi_preview["references"][3]["image_id"] == "primary"
        panel["novel_reference_assets"][0]["role"] = attached[0]["role"]
        with Session(engine) as db:
            db.get(AssetImage, "alternate").meta = {"manual_primary": True}
            db.commit()
        assert not backend.generate.called
        preserved = (await client.post(endpoint, json={})).json()
        assert preserved["panels"] == saved.json()["panels"]

        invalid_panel = {**panel, "novel_reference_assets": [{"asset_id": "key", "image_id": "alternate"}]}
        invalid_board = {**board, "pages": [{"panels": [invalid_panel]}]}
        assert (await client.post(endpoint, json={"storyboard": invalid_board})).status_code == 422

    with Session(engine, expire_on_commit=False) as session:
        agent = SimpleNamespace(
            db=AsyncSessionAdapter(session), episode=session.get(Episode, "episode"),
            backend=backend, run_id="run", image_backend_name="test", image_model="test",
            _compute_panel_sizes=Mock(), panel_sizes={}, size=(512, 512), rendered={},
        )
        await novel_render.render_novel_panels(agent, board, [panel])

    backend.generate.assert_awaited_once()
    draw = backend.generate.await_args.kwargs
    assert draw["prompt"] == preview["prompt"]
    assert draw["negative_prompt"] == preview["negative_prompt"]
    assert draw["reference_images"] == [
        (b"alternate", "image/png"), (png("blue"), "image/png"), (png("red"), "image/png"),
    ]
    assert save_image.await_args.kwargs["meta"]["reference_image_ids"] == ["alternate"]


@pytest.mark.asyncio
async def test_full_novel_render_retries_only_unfinished_or_changed_pages(setup_style, monkeypatch):
    from app.services import page_render

    _, engine, _ = setup_style
    first = {"panel_id": "1-1", "prompt": "Hero enters"}
    second = {"panel_id": "1-2", "prompt": "Hero turns"}
    third = {"panel_id": "2-1", "prompt": "Hero leaves"}
    board = {
        "novel_assets": [],
        "novel_visual_profile": {},
        "pages": [
            {"page_number": 1, "layout": "2x2", "panels": [first, second]},
            {"page_number": 2, "layout": "2x2", "panels": [third]},
        ],
    }
    receipts = {}
    fail_second_page = True

    async def save_page(agent, art, *, metas, signature):
        if fail_second_page and art.page_number == 2:
            raise RuntimeError("image backend unavailable")
        for meta, panel in zip(metas, board["pages"][art.page_number - 1]["panels"], strict=True):
            pid = panel["panel_id"]
            path = f"/{signature}/{pid}.png"
            receipts[pid] = SimpleNamespace(panel_id=pid, image_path=path, meta={**meta, "page_signature": signature})
            agent.rendered[pid] = path

    draw = AsyncMock(side_effect=save_page)
    monkeypatch.setattr(page_render, "draw_page", draw)
    monkeypatch.setattr(
        novel_render, "resolve_role_config", lambda _: SimpleNamespace(provider_key="test", model="test"),
    )
    monkeypatch.setattr(
        novel_render.generation_service, "get_generated_images",
        AsyncMock(side_effect=lambda *args: list(receipts.values())),
    )
    with Session(engine, expire_on_commit=False) as session:
        run = GenerationRun(id="run", stage="render", episode_id="episode", status="running")
        session.add(run)
        session.commit()
        agent = SimpleNamespace(
            db=AsyncSessionAdapter(session), episode=SimpleNamespace(project_id="novel", id="episode"),
            run_id="run", image_backend_name="test", image_model="test",
            _compute_panel_sizes=Mock(), panel_sizes={}, size=(1024, 1024), rendered={},
        )
        with pytest.raises(RuntimeError, match="image backend unavailable"):
            await novel_render.render_novel_pages(agent, board)
        assert draw.await_count == 2
        assert (run.params["pages_completed"], run.params["preparing_page_number"], run.params["page_count"]) == (1, 2, 2)
        saved_first_page = (agent.rendered[first["panel_id"]], agent.rendered[second["panel_id"]])
        fail_second_page = False
        agent.rendered.clear()
        await novel_render.render_novel_pages(agent, board)
        assert draw.await_count == 3
        assert run.params["pages_completed"] == 2 and "preparing_page_number" not in run.params
        assert (agent.rendered[first["panel_id"]], agent.rendered[second["panel_id"]]) == saved_first_page
        saved_second_page = agent.rendered[third["panel_id"]]

        first["dialogue"] = [{"text": "Translated lettering"}]
        run.params = {}
        agent.rendered.clear()
        await novel_render.render_novel_pages(agent, board)
        assert draw.await_count == 3
        assert run.params == {"pages_completed": 2, "page_count": 2}

        first["prompt"] = "Hero steps inside and looks back"
        agent.rendered.clear()
        await novel_render.render_novel_pages(agent, board)
        assert draw.await_count == 4
        assert agent.rendered[third["panel_id"]] == saved_second_page
        assert agent.rendered[first["panel_id"]] != saved_first_page[0]
        assert agent.rendered[second["panel_id"]] != saved_first_page[1]
