import json
from contextlib import asynccontextmanager
from copy import deepcopy
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.dependencies import get_db
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generated_image import GeneratedImage
from app.models.generation_run import GenerationRun
from app.models.project import Project
from app.routers.novel_lettering import router
from app.services import novel_lettering

EPISODE_ID = "chapter-one"
BOARD = {
    "title": "鏡の部屋",
    "synopsis": "晩餐の前",
    "novel_visual_profile": {"era": "fantasy", "color_mode": "monochrome"},
    "pages": [{
        "page_number": 1,
        "layout": "splash",
        "panels": [{
            "panel_id": "1-1",
            "source_refs": [{"chapter_id": "sou", "start": 2, "end": 5}],
            "novel_asset_ids": ["hero"],
            "prompt": "Wide shot, unlettered.",
            "dialogue": [
                {
                    "speaker": "英雄", "text": "大丈夫です。", "type": "speech",
                    "custom_box": {"x_pct": 0.2, "y_pct": 0.4},
                },
                {"speaker": "", "text": "その夜。", "type": "narration", "speaker_position": "bottom-right"},
                {"speaker": "", "text": "ドン", "type": "sfx"},
            ],
            "on_screen_text": "入口",
        }],
    }],
}


class AsyncSessionAdapter:
    def __init__(self, session):
        self.session = session

    @asynccontextmanager
    async def begin(self):
        with self.session.begin():
            yield

    def add(self, row):
        self.session.add(row)

    async def get(self, *args, **kwargs):
        return self.session.get(*args, **kwargs)

    async def scalar(self, query):
        return self.session.scalar(query)

    async def execute(self, query):
        return self.session.execute(query)


@pytest.fixture
def lettering_app():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            Project(id="world", title="A project", language="ja"),
            Branch(id="main", project_id="world", name="Main", is_default=True),
            Episode(id=EPISODE_ID, project_id="world", branch_id="main", number=1, source="novel", status="published"),
            EpisodeMemory(episode_id=EPISODE_ID, type="storyboard_json", content=deepcopy(BOARD)),
            EpisodeMemory(
                episode_id=EPISODE_ID, type="layout_result",
                content={"pages": [{
                    "page_number": 1, "layout": "2x2", "writing_mode": "vertical", "image_path": "old",
                }]},
            ),
            GenerationRun(id="render", episode_id=EPISODE_ID, stage="render", status="succeeded"),
            GeneratedImage(
                id="kept-art", generation_run_id="render", episode_id=EPISODE_ID, panel_id="1-1",
                image_path="original-art", meta={"selected": True},
            ),
        ])
        session.commit()

    async def db():
        with Session(engine, expire_on_commit=False) as session:
            yield AsyncSessionAdapter(session)

    app = FastAPI()
    app.include_router(router, prefix="/api/v1/novels")
    app.dependency_overrides[get_db] = db
    with TestClient(app) as client:
        yield client, engine
    engine.dispose()


def test_translation_preserves_art_placement_and_original_text(lettering_app, monkeypatch):
    client, engine = lettering_app
    target_text = ["没关系。", "那天晚上。", "砰", "入口"]
    calls = []

    async def translate(episode, title, language, lines):
        assert title == BOARD["title"]
        assert language == "zh-CN"
        calls.append(lines)
        assert all(line["language"] == "ja" for line in lines)
        return {line["id"]: text for line, text in zip(lines, target_text, strict=True)}

    def compose(_episode_id, _source, board, images, templates, writing_mode):
        assert images == {"1-1": "original-art"}
        assert templates == {1: "2x2"}
        assert writing_mode == "vertical"
        text = board["pages"][0]["panels"][0]["dialogue"][0]["text"]
        return [{"page_number": 1, "layout": "2x2", "writing_mode": "vertical", "image_path": "page-" + text}]

    monkeypatch.setattr(novel_lettering, "translate_lines", translate)
    monkeypatch.setattr(novel_lettering, "compose_episode_pages", compose)
    path = f"/api/v1/novels/episodes/{EPISODE_ID}/lettering"
    response = client.post(path, json={"language": "zh-CN"})
    assert response.status_code == 200
    result = response.json()
    assert result["output_language"] == "zh-CN"
    assert result["storyboard"]["novel_visual_profile"]["output_language"] == "zh-CN"
    assert result["layout"]["pages"][0]["image_path"] == "page-没关系。"
    expected = deepcopy(BOARD)
    expected["output_language"] = "zh-CN"
    expected["novel_visual_profile"]["output_language"] = "zh-CN"
    panel = expected["pages"][0]["panels"][0]
    for dialogue, text in zip(panel["dialogue"], target_text[:3], strict=True):
        dialogue["text"] = text
    assert result["storyboard"] == expected
    assert client.post(path, json={"language": "zh-CN"}).json() == result
    restored = client.post(path, json={"language": "ja"}).json()["storyboard"]["pages"]
    assert restored == BOARD["pages"]
    assert len(calls) == 1

    with Session(engine) as db:
        art = db.get(GeneratedImage, "kept-art")
        assert art.image_path == "original-art"
        assert art.meta["selected"] is True
        assert db.get(Episode, EPISODE_ID).status == "published"
        saved = db.scalar(select(EpisodeMemory).where(EpisodeMemory.type == "novel_lettering"))
        assert saved.content["slots"]["1-1:dialogue:0"]["text"] == "大丈夫です。"


def test_failed_layout_preserves_previous_board_and_pages(lettering_app, monkeypatch):
    client, engine = lettering_app

    async def translate(episode, title, language, lines):
        return {line["id"]: "测试" for line in lines}

    def fail(*args):
        raise RuntimeError("objects temporarily unavailable")

    monkeypatch.setattr(novel_lettering, "translate_lines", translate)
    monkeypatch.setattr(novel_lettering, "compose_episode_pages", fail)
    response = client.post(f"/api/v1/novels/episodes/{EPISODE_ID}/lettering", json={"language": "zh-CN"})
    assert response.status_code == 409
    with Session(engine) as db:
        assert db.scalar(select(EpisodeMemory).where(EpisodeMemory.type == "storyboard_json")).content == BOARD
        layout = db.scalar(select(EpisodeMemory).where(EpisodeMemory.type == "layout_result"))
        assert layout.content["pages"][0]["image_path"] == "old"
        assert db.scalar(select(EpisodeMemory).where(EpisodeMemory.type == "novel_lettering")) is None


def test_active_render_blocks_lettering_before_llm(lettering_app, monkeypatch):
    client, engine = lettering_app
    with Session(engine) as db:
        db.get(GenerationRun, "render").status = "running"
        db.commit()

    translate = AsyncMock()
    monkeypatch.setattr(novel_lettering, "translate_lines", translate)
    response = client.post(f"/api/v1/novels/episodes/{EPISODE_ID}/lettering", json={"language": "zh-CN"})
    assert response.status_code == 409
    translate.assert_not_awaited()


def test_translation_rejects_changed_ids_or_reordered_lines():
    batch = [{"id": "1-1:dialogue:0"}, {"id": "1-2:dialogue:0"}]
    lines = [{"id": row["id"], "text": "译文"} for row in batch]
    assert list(novel_lettering.parse_translations(json.dumps({"lines": lines}), batch)) == [
        "1-1:dialogue:0", "1-2:dialogue:0",
    ]
    with pytest.raises(ValueError, match="order"):
        novel_lettering.parse_translations(json.dumps({"lines": list(reversed(lines))}), batch)
    with pytest.raises(ValueError, match="exactly one"):
        novel_lettering.parse_translations(json.dumps({"lines": lines[:1]}), batch)
