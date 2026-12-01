"""Verify automatic alias matches and explicit, cutoff-scoped mapping changes."""

import asyncio
from types import SimpleNamespace

from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_page import EpisodePage
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.models.project import Project
from app.routers.novel_adaptation import router
from app.services.continuation_art import _automatic_mappings, freeze_continuation_art
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter, novel_app  # noqa: F401


def test_auto_mapping_only_uses_specific_unambiguous_names_in_both_directions():
    def character(asset_id, name, *aliases):
        return SimpleNamespace(id=asset_id, name=name, type="character", tags={"aliases": list(aliases)})

    novel = {asset.id: asset for asset in [
        character("lead", "北条遥", "遥姐"),
        character("first", "上原真央", "真央", "小真"),
        character("second", "若松舞", "小舞", "小真"),
        character("parent", "柏木雄一", "叔叔"),
        character("ambiguous", "西村雪", "白雪", "雪子"),
    ]}
    manga = {asset.id: asset for asset in [
        character("haruka", "遥姐"),
        character("mao", "真央", "小真"),
        character("uncle", "叔叔"),
        character("snow", "白雪"),
        character("snow-alt", "雪子"),
    ]}
    # The rival, unmappable 雪子 still counts when determining whether 白雪 is unambiguous.
    portraits = {key: [object()] for key in manga if key != "snow-alt"}
    assert _automatic_mappings(novel, manga, portraits) == {"lead": "haruka"}


def test_plan_mapping_uses_only_eligible_portraits_and_clears_locally(novel_app):  # noqa: F811
    api, engine = novel_app
    api.include_router(router, prefix="/api/v1/novels")
    chapter_range = {"chapter_id": "chapter", "start": 1, "end": 1}
    assets = [
        {"id": "lead", "type": "character", "name": "北条遥", "description": "", "locked": False},
        {"id": "villain", "type": "character", "name": "中原翠", "description": "", "locked": False},
    ]
    with Session(engine) as db:
        db.add_all([
            Project(id="manga", title="漫画"),
            Project(id="foreign", title="别的漫画"),
            Branch(id="official", project_id="manga", name="官方"),
            Branch(id="alternate", project_id="manga", name="另一版本"),
            Episode(id="base", project_id="manga", branch_id="official", number=2, label="第二话"),
            Episode(id="later", project_id="manga", branch_id="official", number=3),
            Episode(id="different", project_id="manga", branch_id="alternate", number=1),
            EpisodePage(episode_id="base", page_index=0, image_path="base.png"),
            EpisodePage(episode_id="base", page_index=1, image_path="epilogue.png"),
            NovelSeries(id="overlord", title="原著"),
            NovelVolume(id="volume", series_id="overlord", number=1, title="第1卷", source_hash="source"),
            NovelChapter(id="chapter", volume_id="volume", number=1, title="第1章"),
            NovelParagraph(chapter_id="chapter", number=1, text="黑暗中有人敲门。"),
            Asset(id="lead", project_id="overlord", type="character", name="北条遥", tags={"aliases": ["遥姐"]}),
            Asset(id="villain", project_id="overlord", type="character", name="中原翠"),
        ])
        for asset_id, name, episode_id, index, project_id in [
            ("auto", "遥姐", "base", 0, "manga"),
            ("manual", "遥", "base", 0, "manga"),
            ("same-ep-later", "后记页人物", "base", 1, "manga"),
            ("future", "未来话人物", "later", 0, "manga"),
            ("other-edition", "另一版本人物", "different", 0, "manga"),
            ("other-project", "别的项目人物", "base", 0, "foreign"),
        ]:
            db.add(Asset(
                id=asset_id, project_id=project_id, type="character", name=name, episode_ids={episode_id: True},
            ))
            db.add(AssetImage(
                id=asset_id + "-image", asset_id=asset_id, kind="reference", image_path=asset_id + ".png",
                meta={"source_episode_id": episode_id, "page_index": index, "grounded": True},
            ))
        db.add(AssetImage(id="novel-image", asset_id="lead", kind="reference", image_path="novel.png", meta={}))
        db.flush()
        plan = asyncio.run(freeze_continuation_art(AsyncSessionAdapter(db), "manga", {
            "continuation": {"base_episode_id": "base", "base_page_number": 1, "series_id": "overlord"},
            "chapter_ids": ["chapter"], "limits": [chapter_range], "pages_per_episode": 1, "visual_profile": {},
            "assets": assets,
            "episodes": [{"title": "开门", "sources": [chapter_range], "episode_id": None}],
        }))
        assert plan["assets"][0]["manga_asset_id"] == "auto"
        db.add(NovelAdaptation(id="plan", project_id="manga", payload=plan))
        db.add(NovelAdaptation(id="reserved", project_id="manga", payload={
            **plan, "episodes": [{**plan["episodes"][0], "reserved_id": "base"}],
        }))
        db.commit()

    client = TestClient(api)
    url = "/api/v1/novels/series/manga/plans/plan"
    options = client.get(url + "/manga-characters")
    assert options.status_code == 200
    assert {item["id"] for item in options.json()} == {"auto", "manual"}
    request = {
        "episodes": plan["episodes"],
        "assets": [{"id": item["id"], "description": item["description"], "locked": item["locked"]} for item in assets],
    }
    for invalid in ("same-ep-later", "future", "other-edition", "other-project", "manual-image"):
        request["assets"][0]["manga_asset_id"] = invalid
        assert client.put(url, json=request).status_code == 422

    request["assets"][0]["manga_asset_id"] = "manual"
    request["assets"][0]["image_path"] = "forged.png"
    request["assets"][1]["manga_asset_id"] = "manual"
    assert client.put(url, json=request).status_code == 422
    request["assets"][1].pop("manga_asset_id")
    assert client.put(url.removesuffix("/plan") + "/reserved", json=request).status_code == 409

    saved = client.put(url, json=request)
    assert saved.status_code == 200, saved.text
    payload = saved.json()
    snapshot = payload["continuation"]["asset_references"]["lead"]
    assert snapshot["manga"][0]["image_path"] == "manual.png"
    assert snapshot["novel"][0]["image_path"] == "novel.png"
    assert payload["assets"][0]["manga_asset_name"] == "遥"
    assert payload["continuation"]["page_references"] == plan["continuation"]["page_references"]

    request["assets"][0]["manga_asset_id"] = None
    cancelled = client.put(url, json=request)
    assert cancelled.status_code == 200, cancelled.text
    assert "manga_asset_id" not in cancelled.json()["assets"][0]
    assert cancelled.json()["continuation"]["asset_references"]["lead"]["manga"] == []
    request["assets"][0].pop("manga_asset_id")
    assert "manga_asset_id" not in client.put(url, json=request).json()["assets"][0]
    with Session(engine) as db:
        assert db.get(Asset, "lead").tags == {"aliases": ["遥姐"]}
        assert db.get(AssetImage, "manual-image").image_path == "manual.png"
