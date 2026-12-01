import asyncio
from io import BytesIO
from unittest.mock import AsyncMock

import pytest
from app.database import Base
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.episode_page import EpisodePage
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.panel import Panel
from app.models.project import Project
from app.services import continuation_match
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


class AsyncSessionAdapter:
    def __init__(self, session):
        self.session = session

    async def execute(self, statement):
        return self.session.execute(statement)

    async def scalar(self, statement):
        return self.session.scalar(statement)

    async def scalars(self, statement):
        return self.session.scalars(statement)


@pytest.fixture
def source():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            Project(id="comic", title="漫画"),
            Project(id="novel", title="原著"),
            Project(id="other", title="另一部小说"),
            Branch(id="official", project_id="comic", name="官方"),
            Branch(id="alternate", project_id="comic", name="另一版"),
            NovelSeries(id="novel", title="原著"),
            NovelSeries(id="other", title="其他"),
            NovelVolume(id="vol", series_id="novel", number=1, title="第一卷", source_hash="a"),
            NovelVolume(id="elsewhere", series_id="other", number=1, title="其他", source_hash="b"),
            NovelChapter(id="opening", volume_id="vol", number=1, title="铁匠铺"),
            NovelChapter(id="next", volume_id="vol", number=2, title="密室"),
            NovelChapter(id="foreign", volume_id="elsewhere", number=1, title="密室"),
            NovelParagraph(chapter_id="opening", number=1, text="铁匠递给她一把钥匙。"),
            NovelParagraph(chapter_id="opening", number=2, text="她转动生锈的门锁。"),
            NovelParagraph(chapter_id="next", number=1, text="门后亮起蓝色灯火。"),
            NovelParagraph(chapter_id="foreign", number=1, text="另一系列中门后亮起蓝色灯火。"),
        ])
        episode = Episode(id="cutoff", project_id="comic", branch_id="official", number=2)
        session.add_all([
            episode,
            Episode(id="previous", project_id="comic", branch_id="official", number=1),
            Episode(id="future", project_id="comic", branch_id="official", number=3),
            Episode(id="other-branch", project_id="comic", branch_id="alternate", number=1),
            EpisodePage(episode_id=episode.id, page_index=0, image_path="page-one"),
            EpisodePage(episode_id=episode.id, page_index=1, image_path="page-two"),
            EpisodePage(episode_id="future", page_index=0, image_path="future-page"),
            Panel(episode_id=episode.id, page_index=1, panel_index=0, ocr_text="她转动生锈的门锁。"),
            EpisodeMemory(episode_id=episode.id, type="summary", content={
                "summary": "她拿了钥匙后来到门口。",
                "page_dialogues": [
                    {"page_number": 1, "lines": [{"text": "铁匠递给她一把钥匙。"}]},
                    {"page_number": 999, "lines": [{"text": "未登记漫画页"}]},
                ],
            }),
            EpisodeMemory(episode_id="previous", type="summary", content={"summary": "前一话到了铁匠铺。"}),
            EpisodeMemory(episode_id="future", type="summary", content={"summary": "未来漫画内容"}),
            EpisodeMemory(episode_id="other-branch", type="summary", content={"summary": "另一分支内容"}),
        ])
        session.commit()
        yield session, AsyncSessionAdapter(session), episode
    engine.dispose()


def _candidate():
    return {
        "timeline": "current",
        "coverage": "complete",
        "anchors": [
            {
                "page": 1, "manga_quote": "铁匠递给她一把钥匙",
                "chapter_id": "opening", "paragraph": 1, "novel_quote": "铁匠递给她一把钥匙",
            },
            {
                "page": 2, "manga_quote": "她转动生锈的门锁",
                "chapter_id": "opening", "paragraph": 2, "novel_quote": "她转动生锈的门锁",
            },
        ],
        "next": {"chapter_id": "next", "paragraph": 1, "quote": "门后亮起蓝色灯火"},
        "reason": "两页和原著按顺序对应，接在开锁之后。",
        "next_action": "门后亮起蓝色灯火。",
    }


def test_uses_current_and_prior_manga_only_and_returns_verified_cross_chapter_start(source, monkeypatch):
    _, db, episode = source
    model = AsyncMock(return_value={"candidates": [_candidate()]})
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "recommended"
    candidate, = result["candidates"]
    assert (candidate["chapter_id"], candidate["start"]) == ("next", 1)
    assert candidate["base_page_number"] == 2
    assert "漫画第2页" in candidate["evidence"]
    assert "第1卷第1章 铁匠铺第2段" in candidate["evidence"]
    assert "第1卷第2章 密室第1段" in candidate["evidence"]
    payload = model.call_args.args[1]
    assert payload["manga"]["prev_summary"] == "前一话到了铁匠铺。"
    assert list(payload["pages"]) == [1, 2]
    assert "未来漫画内容" not in str(payload)
    assert "另一分支内容" not in str(payload)
    assert {passage["chapter_id"] for passage in payload["source_passages"]} == {"opening", "next"}


@pytest.mark.parametrize("defect", ["page", "source", "gap", "quote"])
def test_rejects_unverifiable_page_source_or_next_passage(source, monkeypatch, defect):
    _, db, episode = source
    candidate = _candidate()
    if defect == "page":
        candidate["anchors"][-1].update(page=999)
    elif defect == "source":
        candidate["next"]["chapter_id"] = "foreign"
    elif defect == "gap":
        candidate["anchors"] = candidate["anchors"][:1]
    else:
        candidate["anchors"][-1]["novel_quote"] = "未经核实的原文"
    monkeypatch.setattr(
        continuation_match, "_verify_with_model", AsyncMock(return_value={"candidates": [candidate]}),
    )
    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))
    assert result["status"] == "manual"
    assert result["candidates"] == []


def test_retains_partial_paragraph_and_exposes_the_first_undrawn_action(source, monkeypatch):
    session, db, episode = source
    last = session.query(NovelParagraph).filter_by(chapter_id="opening", number=2).one()
    last.text = "她转动生锈的门锁。门后亮起蓝色灯火。"
    session.commit()
    candidate = _candidate()
    candidate["coverage"] = "partial"
    candidate["next"].update(chapter_id="opening", paragraph=2)
    monkeypatch.setattr(
        continuation_match, "_verify_with_model", AsyncMock(return_value={"candidates": [candidate]}),
    )

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "recommended"
    candidate, = result["candidates"]
    assert (candidate["chapter_id"], candidate["start"]) == ("opening", 2)
    assert candidate["next_action"] == "门后亮起蓝色灯火。"


def test_flashback_candidate_requires_confirmation(source, monkeypatch):
    _, db, episode = source
    candidate = _candidate()
    candidate["timeline"] = "flashback"
    current = _candidate()
    current["anchors"] = current["anchors"][:1]
    current["next"] = {"chapter_id": "opening", "paragraph": 2, "quote": "她转动生锈的门锁"}
    model = AsyncMock(return_value={"candidates": [candidate, current]})
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "ambiguous"
    assert [(item["chapter_id"], item["start"]) for item in result["candidates"]] == [
        ("next", 1), ("opening", 2),
    ]


def test_model_failure_keeps_manual_available(source, monkeypatch):
    _, db, episode = source
    monkeypatch.setattr(continuation_match, "_verify_with_model", AsyncMock(side_effect=RuntimeError("provider error")))

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "manual"
    assert "手动" in result["note"]


def test_previously_adopted_end_advances_without_model_and_rejects_foreign_source(source, monkeypatch):
    _, db, episode = source
    model = AsyncMock()
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)

    def match(chapter_id, end):
        return asyncio.run(continuation_match.match_continuation(
            db, episode, "novel", previous_end={"chapter_id": chapter_id, "end": end},
        ))

    result = match("opening", 2)
    assert result["status"] == "recommended"
    assert result["candidates"][0]["chapter_id"] == "next"
    assert result["candidates"][0]["start"] == 1
    assert match("foreign", 1)["status"] == "manual"
    assert match("opening", 9)["status"] == "manual"
    assert match("next", 1)["status"] == "manual"
    model.assert_not_called()


def test_distinct_actions_in_the_same_paragraph_remain_separate(source, monkeypatch):
    session, db, episode = source
    last = session.query(NovelParagraph).filter_by(chapter_id="opening", number=2).one()
    last.text = "她转动生锈的门锁。门后亮起蓝色灯火。她的同伴举起盾牌。"
    session.commit()
    first = _candidate()
    first["coverage"] = "partial"
    first["next"].update(chapter_id="opening", paragraph=2)
    second = _candidate()
    second.update(timeline="parallel", coverage="partial", next_action="她的同伴举起盾牌。")
    second["next"].update(chapter_id="opening", paragraph=2, quote="她的同伴举起盾牌")
    model = AsyncMock(return_value={"candidates": [first, second]})
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "ambiguous"
    assert [item["next_action"] for item in result["candidates"]] == ["门后亮起蓝色灯火。", "她的同伴举起盾牌。"]


def test_missing_page_evidence_stays_manual_without_calling_model(source, monkeypatch):
    session, db, episode = source
    session.query(EpisodePage).filter_by(episode_id=episode.id).delete()
    session.commit()
    model = AsyncMock()
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "manual"
    model.assert_not_called()


def test_summary_retrieval_keeps_relevant_chapters_and_bounds_unrelated_passages(source, monkeypatch):
    session, db, episode = source
    session.query(NovelChapter).filter_by(id="opening").one().analysis = {
        "summary": "铁匠递给她一把钥匙，她转动生锈的门锁。",
        "scenes": [{"title": "门锁", "summary": "她转动生锈的门锁", "evidence": [{"paragraph_number": 2}]}],
    }
    for i in range(3, 15):
        chapter_id = f"chapter-{i}"
        session.add(NovelChapter(id=chapter_id, volume_id="vol", number=i, title="远海", analysis={
            "summary": "港口船只驶离。",
        }))
        session.add(NovelParagraph(chapter_id=chapter_id, number=1, text="港口船只驶离。"))
    session.commit()
    model = AsyncMock(return_value={"candidates": [_candidate()]})
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "recommended"
    assert {chapter["chapter_id"] for chapter in model.call_args.args[1]["source_passages"]} == {"opening", "next"}


@pytest.fixture
def image_bytes():
    buffer = BytesIO()
    Image.new("RGB", (120, 190), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def test_search_keeps_the_action_after_a_compressed_final_exchange(source):
    session, db, _ = source
    for n in range(3, 130):
        text = "锻造炉火通红。" if n % 8 == 0 else "旁白。"
        if n == 98:
            text = "你怎么知道我家住哪？"
        if n == 110:
            text = "她打开了公寓的门。"
        session.add(NovelParagraph(chapter_id="opening", number=n, text=text))
    session.commit()
    chapters = asyncio.run(continuation_match._chapters(db, "novel"))
    windows = asyncio.run(continuation_match._source_windows(
        db, chapters, [0], ["锻造炉火通红。"], ending_cue="怎么知道我家住哪",
    ))
    assert windows["opening"][110] == "她打开了公寓的门。"


def test_silent_final_page_uses_image_evidence_and_not_other_episodes(source, monkeypatch, image_bytes):
    session, db, episode = source
    session.query(Panel).filter_by(episode_id=episode.id).delete()
    session.commit()
    loaded = []

    def load_image(_bucket, path):
        loaded.append(path)
        return image_bytes

    monkeypatch.setattr(continuation_match.storage_service, "get_object_bytes", load_image)
    visual = AsyncMock(return_value={"pages": [
        {"page": 2, "kind": "story", "description": "女孩转动生锈的门锁。"},
        {"page": 1, "kind": "story", "description": "从未发送给视觉模型的图像。"},
        {"page": 999, "kind": "non_story", "description": ""},
    ]})
    monkeypatch.setattr(continuation_match, "_model_json", visual)
    candidate = _candidate()
    candidate["anchors"][1]["manga_quote"] = "女孩转动生锈的门锁"
    verify = AsyncMock(return_value={"candidates": [candidate]})
    monkeypatch.setattr(continuation_match, "_verify_with_model", verify)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "recommended"
    candidate, = result["candidates"]
    assert candidate["base_page_number"] == 2
    assert "漫画第2页画面描述" in candidate["evidence"]
    assert loaded == ["page-two"]
    _, role, _, _, blocks = visual.call_args.args
    assert role == "vision_llm"
    assert blocks[0]["text"] == "漫画第2页"
    assert blocks[1]["image_url"]["url"].startswith("data:image/webp;base64,")
    assert verify.call_args.args[1]["visual_page_observations"] == {2: "女孩转动生锈的门锁。"}
    assert verify.call_args.args[1]["non_story_pages"] == []


def test_unreadable_silent_ending_never_automatically_recommends_an_earlier_page(
    source, monkeypatch, image_bytes,
):
    session, db, episode = source
    session.add(EpisodePage(episode_id=episode.id, page_index=2, image_path="silent-page"))
    session.commit()
    monkeypatch.setattr(continuation_match.storage_service, "get_object_bytes", lambda *_: image_bytes)
    monkeypatch.setattr(continuation_match, "_model_json", AsyncMock(side_effect=RuntimeError("offline")))
    monkeypatch.setattr(
        continuation_match, "_verify_with_model", AsyncMock(return_value={"candidates": [_candidate()]}),
    )

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "ambiguous"
    assert "base_page_number" not in result["candidates"][0]


def test_verified_non_story_end_preserves_last_story_page_number(source, monkeypatch, image_bytes):
    session, db, episode = source
    session.add(EpisodePage(episode_id=episode.id, page_index=2, image_path="credit-page"))
    session.commit()
    monkeypatch.setattr(continuation_match.storage_service, "get_object_bytes", lambda *_: image_bytes)
    visual = AsyncMock(return_value={"pages": [{"page": 3, "kind": "non_story", "description": "制作人员名单"}]})
    monkeypatch.setattr(continuation_match, "_model_json", visual)
    monkeypatch.setattr(
        continuation_match, "_verify_with_model", AsyncMock(return_value={"candidates": [_candidate()]}),
    )

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "recommended"
    assert result["candidates"][0]["base_page_number"] == 2


def test_fully_silent_comic_can_match_with_two_visual_anchors(source, monkeypatch, image_bytes):
    session, db, episode = source
    session.query(Panel).filter_by(episode_id=episode.id).delete()
    session.query(EpisodeMemory).filter_by(episode_id=episode.id).delete()
    session.commit()
    monkeypatch.setattr(continuation_match.storage_service, "get_object_bytes", lambda *_: image_bytes)
    visual = AsyncMock(return_value={"pages": [
        {"page": 1, "kind": "story", "description": "铁匠递给她一把钥匙。"},
        {"page": 2, "kind": "story", "description": "她转动生锈的门锁。"},
    ]})
    monkeypatch.setattr(continuation_match, "_model_json", visual)
    monkeypatch.setattr(
        continuation_match, "_verify_with_model", AsyncMock(return_value={"candidates": [_candidate()]}),
    )

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "recommended"
    assert result["candidates"][0]["evidence"].count("画面描述") == 2


def test_silent_comic_without_available_images_keeps_manual_entry(source, monkeypatch):
    session, db, episode = source
    session.query(Panel).filter_by(episode_id=episode.id).delete()
    session.query(EpisodeMemory).filter_by(episode_id=episode.id).delete()
    session.commit()
    monkeypatch.setattr(continuation_match.storage_service, "get_object_bytes", lambda *_: None)
    model = AsyncMock()
    monkeypatch.setattr(continuation_match, "_model_json", model)

    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))

    assert result["status"] == "manual"
    assert "画面描述" in result["note"]
    model.assert_not_called()


def test_numeric_string_ordinals_from_live_provider(source, monkeypatch):
    _, db, episode = source
    candidate = _candidate()
    for anchor in candidate["anchors"]:
        anchor.update(page=str(anchor["page"]), paragraph=str(anchor["paragraph"]))
    candidate["next"]["paragraph"] = "1"
    model = AsyncMock(return_value={"candidates": [candidate]})
    monkeypatch.setattr(continuation_match, "_verify_with_model", model)
    result = asyncio.run(continuation_match.match_continuation(db, episode, "novel"))
    assert result["status"] == "recommended"
    assert result["candidates"][0]["chapter_id"] == "next"
    candidate["anchors"][-1]["page"] = "2 or 3"
    assert asyncio.run(continuation_match.match_continuation(db, episode, "novel"))["status"] == "manual"
