from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.core.image_backend import ImageResult
from app.core.telemetry import get_usage_context
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.novel import NovelSeries, NovelStyleReference
from app.routers.novel_render import router
from app.services import novel_render, storage_service
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_novel_source import novel_app  # noqa: F401

ENDPOINT = "/api/v1/novels/series/overlord/assets/porter/original-design"
REQUEST = {"framing": "half_body", "reason": "书内插图未找到，多次递出包裹。", "design_notes": "绿围巾"}


@pytest.fixture
def curator(novel_app, monkeypatch):  # noqa: F811
    api, engine = novel_app
    api.include_router(router, prefix="/api/v1/novels")
    raw = BytesIO()
    Image.new("RGB", (32, 32), "green").save(raw, format="WEBP")
    objects = {"style.webp": raw.getvalue()}
    monkeypatch.setattr(storage_service, "upload_file", lambda _, key, data, mime: objects.update({key: data}))
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda _, key: objects.get(key))

    async def draw(**kwargs):
        assert get_usage_context().project_id == "overlord"
        return ImageResult(raw.getvalue(), meta={"model": "test-model"})

    provider = Mock(return_value=SimpleNamespace(generate=AsyncMock(side_effect=draw)))
    monkeypatch.setattr(novel_render, "get_image_backend", provider)
    monkeypatch.setattr(novel_render, "resolve_role_config", lambda _: SimpleNamespace(
        provider_key="custom-image", interface_type="openai_compatible", model="bound-model",
    ))
    with Session(engine) as session:
        session.add_all([
            NovelSeries(id="overlord", title="Original", visual_profile={
                "image_backend": "antigravity", "style_preset": "anime_cel", "style_reference_ids": ["ink"],
            }),
            NovelSeries(id="other", title="Other series"),
            NovelStyleReference(id="ink", series_id="overlord", filename="style.webp", object_key="style.webp",
                                mime_type="image/webp", digest="style"),
            Asset(id="porter", project_id="overlord", name="值班员", type="character", description="原文写他戴眼镜"),
            Asset(id="box", project_id="overlord", name="包裹", type="item"),
            AssetImage(id="archived", asset_id="porter", kind="source_archive", image_path="old.png",
                       meta={"source": "novel_illustration"}),
            Branch(id="branch", project_id="overlord", name="main", is_default=True),
            Episode(id="episode", project_id="overlord", branch_id="branch", number=1, source="novel"),
        ])
        session.commit()
    return TestClient(api), engine, provider, objects


@pytest.mark.parametrize(("framing", "override", "size", "cue"), [
    ("half_body", "antigravity", (1024, 1024), "head to waist"),
    ("full_body", "", (1024, 1536), "head to toe"),
])
def test_original_enters_gallery_and_unlocked_panels(curator, framing, override, size, cue):
    client, engine, provider, objects = curator
    with Session(engine) as session:
        series = session.get(NovelSeries, "overlord")
        series.visual_profile = {**series.visual_profile, "image_backend": override}
        session.commit()
    payload = {**REQUEST, "framing": framing}
    created = client.post(ENDPOINT, json=payload)
    assert created.status_code == 200, created.text
    result = created.json()
    assert (result["status"], result["source"], result["framing"]) == ("created", "novel_original_design", framing)
    provider.assert_called_once_with(backend_name=override or None, model=None if override else "bound-model")
    call = provider.return_value.generate.await_args.kwargs
    assert cue in call["prompt"] and "绿围巾" in call["prompt"] and "戴眼镜" in call["prompt"]
    assert "Full color" in call["prompt"] and call["size"] == size
    assert call["reference_images"] == [(objects["style.webp"], "image/webp")]
    with Session(engine) as session:
        image = session.get(AssetImage, result["image_id"])
        assert objects[image.image_path] == objects["style.webp"]
        assert image.meta["source_mime_type"] == "image/webp" and result["image_url"].endswith(image.image_path)
        assert not image.meta.get("manual_primary")
        assert "绿围巾" not in session.get(Asset, "porter").description
    assert client.post(ENDPOINT, json=payload).json() == {**result, "status": "reused"}
    provider.return_value.generate.assert_awaited_once()

    panels = [{"panel_id": pid, "prompt": "值班员递出包裹", "novel_asset_ids": ["porter"]} for pid in ("1-1", "2-1")]
    porter = {"id": "porter", "type": "character", "name": "值班员", "description": "", "locked": False}
    board = {"novel_assets": [porter],
             "novel_visual_profile": {}, "pages": [{"panels": [p]} for p in panels]}
    episode_url = "/api/v1/novels/episodes/episode"
    preview = client.post(episode_url + "/render-preview", json={"storyboard": board}).json()
    assert [p["references"][0]["image_id"] for p in preview["pages"]] == [result["image_id"]] * 2
    assert client.post(episode_url + "/asset-readiness", json={"storyboard": board}).json()["suggestions"] == []
    panels[0]["novel_reference_assets"] = []
    preview = client.post(episode_url + "/render-preview", json={"storyboard": board}).json()
    assert not preview["pages"][0]["references"]

    with Session(engine) as session:
        session.add(AssetImage(id="book", asset_id="porter", kind="reference", image_path="book.png",
                               meta={"source": "novel_illustration"}))
        session.commit()
    existing = client.post(ENDPOINT, json=payload).json()
    assert existing["image_id"] == "book" and existing["status"] == "reused"
    assert existing["framing"] is None and existing["source"] == "novel_illustration"
    provider.return_value.generate.assert_awaited_once()


def test_errors_do_not_create_designs(curator):
    client, engine, provider, _ = curator
    assert client.post(ENDPOINT.replace("/overlord/", "/other/"), json=REQUEST).status_code == 404
    assert client.post(ENDPOINT.replace("/porter/", "/box/"), json=REQUEST).status_code == 404
    assert client.post(ENDPOINT, json={**REQUEST, "framing": "unknown"}).status_code == 422
    assert client.post(ENDPOINT, json={**REQUEST, "reason": " "}).status_code == 422
    provider.assert_not_called()
    provider.return_value.generate.side_effect = [ImageResult(b"invalid"), ImageResult(b"")]
    for _ in range(2):
        assert client.post(ENDPOINT, json=REQUEST).status_code == 502
    with Session(engine) as session:
        assert session.scalar(select(AssetImage.id).where(AssetImage.kind == "reference")) is None


def test_legacy_generated_reference_can_be_adopted_without_redrawing(curator):
    from app.schemas.novel_adaptation import VisualProfile

    client, engine, provider, _ = curator
    with Session(engine) as session:
        profile = VisualProfile.from_saved(session.get(NovelSeries, "overlord").visual_profile)
        key = novel_render.design_key(
            {"name": "值班员", "description": "原文写他戴眼镜"},
            profile.model_dump(exclude={"output_language", "image_backend"}),
        )
        session.add(AssetImage(id="old-design", asset_id="porter", kind="reference", image_path="design.png",
                               meta={"novel_design_key": key}))
        session.commit()
    adopted = client.post(ENDPOINT, json=REQUEST).json()
    assert adopted["status"] == "reused" and adopted["source"] == "novel_original_design"
    assert adopted["image_id"] == "old-design" and adopted["framing"] is None
    with Session(engine) as session:
        session.add(AssetImage(id="manual", asset_id="porter", kind="reference", image_path="user.png",
                               meta={"manual_primary": True, "source": "user_upload"}))
        session.commit()
    result = client.post(ENDPOINT, json=REQUEST).json()
    assert result["image_id"] == "manual" and result["source"] == "user_upload"
    provider.assert_not_called()
