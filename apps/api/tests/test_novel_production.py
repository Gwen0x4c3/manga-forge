import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.core import llm
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.episode_page import EpisodePage
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation, NovelContinuationEpisode
from app.models.project import Project
from app.routers import novel_adaptation, novel_continuation
from app.services import (
    novel_production,
    novel_render,
    novel_storyboard,
    novel_understanding,
    page_render,
    render_agent,
    storage_service,
)
from app.services.novel_production import ArtReview
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter, novel_app  # noqa: F401
from test_page_render import png

from workers.tasks.novel_adaptation import produce_with_db


@pytest.mark.parametrize("linked", [False, True], ids=["novel", "source-continuation"])
def test_one_click_through_publication_and_resume(novel_app, monkeypatch, linked):  # noqa: F811
    api, engine = novel_app
    api.include_router(novel_adaptation.router, prefix="/novels")
    api.include_router(novel_continuation.router, prefix="/novels")
    client = TestClient(api)
    with Session(engine) as db:
        db.add_all(
            [
                Branch(id="b", project_id="overlord", name="main", is_default=True),
                NovelSeries(id="overlord", title="样书"),
                NovelVolume(id="v", series_id="overlord", number=1, title="卷", source_hash="v"),
                NovelChapter(id="c", volume_id="v", number=1, title="信", analysis_status="pending"),
            ]
        )
        if linked:
            db.add_all(
                [
                    Project(id="m", title="原版"),
                    Branch(id="canon", project_id="m", name="main", is_default=True),
                    Episode(id="base", project_id="m", branch_id="canon", source="import_local", number=1),
                    EpisodePage(episode_id="base", page_index=0, image_path="original.png"),
                ]
            )
        for number in range(1, 7):
            db.add(NovelParagraph(chapter_id="c", number=number, text=f"码头的第{number}盏灯亮了。"))
        db.commit()

    queue = Mock()
    monkeypatch.setattr("app.routers.generation.celery_client.send_task", queue)
    monkeypatch.setattr(novel_adaptation, "ensure_llm_configured", lambda: None)
    monkeypatch.setattr(llm, "get_active_model", lambda *_: "fixture")

    async def understand(db, cid):
        chapter = await db.get(NovelChapter, cid)
        chapter.analysis_status = "completed"
        chapter.analysis = {"scenes": [{"title": "灯火", "summary": "灯亮了。", "paragraph_numbers": [2, 4]}]}
        await db.commit()

    read = AsyncMock(side_effect=understand)
    monkeypatch.setattr(novel_understanding, "understand_chapter", read)

    async def draw(episode, run, spec, plan, group, n, previous, language, **kwargs):
        assert language == "zh-CN"
        assert all(2 <= p.number <= 5 and (not linked or p.number != 3) for p, _ in group)
        return {
            "page_number": n,
            "page_kind": "reveal" if n == 3 else "scene",
            "layout": "splash",
            "panels": [
                {
                    "panel_id": f"{n}-1",
                    "prompt": f"Lamp number {n}",
                    "scene": "灯亮了",
                    "novel_asset_ids": [],
                    "dialogue": [{"speaker": "甲", "text": "亮了。"}],
                    "source_refs": spec["sources"],
                }
            ],
        }

    writer = AsyncMock(side_effect=draw)
    monkeypatch.setattr(novel_storyboard, "draw_script_page", writer)
    editorial = AsyncMock(return_value={2: "Show the second light appearing."})
    monkeypatch.setattr(novel_storyboard, "review_storyboard", editorial)
    flag = ArtReview(issue="missing_action", panel=1, evidence="Lamp is off", correction="Turn the lamp on")
    ok = ArtReview(issue="none", panel=0, evidence="", correction="")
    monkeypatch.setattr(page_render, "review_art", AsyncMock(side_effect=[flag, ok, flag]))
    result = SimpleNamespace(image_data=png("green"), meta={})
    backend = SimpleNamespace(
        generate=AsyncMock(side_effect=[result, result, RuntimeError("interrupted"), result, result])
    )
    providers = Mock(return_value=backend)
    monkeypatch.setattr(render_agent, "get_image_backend", providers)
    monkeypatch.setattr(
        novel_render, "resolve_role_config", lambda *_: SimpleNamespace(provider_key="fixture", model="fixture")
    )
    blobs = {"original.png": png("blue")}
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda bucket, key: blobs[key])
    monkeypatch.setattr(storage_service, "upload_file", lambda bucket, key, data, *a, **kw: blobs.update({key: data}))

    url = "/novels/episodes/base/continuation/produce" if linked else "/novels/series/overlord/produce"
    cut = {
        "series_id": "overlord",
        "chapter_id": "c",
        "start": 2,
        "end_chapter_id": "c",
        "skip_ranges": [{"chapter_id": "c", "start": 3, "end": 3}, {"chapter_id": "c", "start": 6, "end": 6}],
    }
    body = {
        **(cut if linked else {"chapter_ids": ["c"], "first_paragraph": 2, "last_paragraph": 5}),
        "episode_count": 1,
        "pages_per_episode": 3,
    }

    def submit():
        response = client.post(url, json=body)
        assert response.status_code == 202, response.text
        return response.json()

    receipt = submit()
    assert submit()["run_id"] == receipt["run_id"] and queue.call_count == 1

    def work():
        with Session(engine, expire_on_commit=False) as session:
            asyncio.run(produce_with_db(AsyncSessionAdapter(session), receipt["run_id"]))

    with pytest.raises(RuntimeError, match="interrupted"):
        work()
    assert read.await_count == 1
    assert backend.generate.await_count == 3
    with Session(engine) as db:
        # The author switches providers after an outage. A saved page and the original allowance survive the change.
        db.get(NovelSeries, "overlord").visual_profile = {"image_backend": "codex_imagegen", "max_auto_redraws": 2}
        db.commit()
    assert submit()["run_id"] == receipt["run_id"]
    work()
    assert submit()["status"] == "succeeded"
    assert queue.call_count == 2 and backend.generate.await_count == 5
    assert writer.await_count == 4 and editorial.await_count == 1 and read.await_count == 1
    assert [c.kwargs["backend_name"] for c in providers.call_args_list] == [None, "codex_imagegen"]
    with Session(engine) as db:
        eid = receipt["episode_id"]
        episode = db.get(Episode, eid)
        assert episode.status == "published"
        assert (
            (episode.parent_episode_id == "base" and episode.branch_id != "canon")
            if linked
            else episode.branch_id == "b"
        )
        receipt_row = db.get(GenerationRun, receipt["run_id"])
        assert receipt_row.params["auto_redraws_used"] == 1
        assert receipt_row.params["auto_redraw_limit"] == 1
        assert receipt_row.params["editorial_pages"] == [2]
        assert {n: v["status"] for n, v in receipt_row.params["proof_results"].items()} == {
            "3": "corrected",
            "1": "flagged",
        }
        layout = db.scalar(
            select(EpisodeMemory).where(EpisodeMemory.episode_id == eid, EpisodeMemory.type == "layout_result")
        )
        assert [p["page_number"] for p in layout.content["pages"]] == [1, 2, 3]
        assert all(blobs[p["image_path"]] for p in layout.content["pages"])
        plan = db.get(NovelAdaptation, receipt_row.params["plan_id"]).payload
        assert plan["episodes"][0]["title"] == "灯火"
    if not linked:
        next_cut = client.get("/novels/series/overlord/next-production").json()["source"]
        assert next_cut == {"chapter_ids": ["c"], "first_paragraph": 1, "last_paragraph": 1}


def test_established_style_only_proofs_high_risk_pages():
    def page(n, assets, kind="scene"):
        return {"page_number": n, "page_kind": kind, "layout": "2_vertical", "panels": [{"novel_asset_ids": assets}]}

    board = {
        "novel_assets": [{"id": "a", "type": "character"}, {"id": "b", "type": "character"}],
        "pages": [page(1, ["a"]), page(2, ["a", "b"]), page(3, ["b"], "reveal")],
    }
    assert novel_production.select_proof_pages(board, established=False) == [3, 2]
    assert novel_production.select_proof_pages(board, established=True) == [3]
    assert novel_production.select_proof_pages({**board, "pages": [board["pages"][0]]}, established=True) == []


@pytest.mark.parametrize(
    "verdict, budget, expected",
    [
        (None, 2, "unverified"),
        ({"issue": "none"}, 1, "passed"),
        (
            {"issue": "composition", "panel": 1, "evidence": "Face is cut off", "correction": "Widen frame"},
            0,
            "flagged",
        ),
    ],
)
def test_proofs_without_a_paid_correction(monkeypatch, verdict, budget, expected):
    run = SimpleNamespace(params={"auto_redraw_limit": budget})
    art = SimpleNamespace(page_number=7, prompt="Look out the window.")
    original = SimpleNamespace(image_data=png("green"))
    review = ArtReview.model_validate(verdict) if verdict else None
    monkeypatch.setattr(page_render, "review_art", AsyncMock(return_value=review))
    generate = AsyncMock()
    result, prompt = asyncio.run(page_render.check_proof(None, run, art, [], original, generate))
    assert result is original and prompt == art.prompt
    assert run.params["proof_results"]["7"]["status"] == expected
    generate.assert_not_called()


def test_continuation_design_reuses_the_same_edition_and_branch(novel_app, monkeypatch):  # noqa: F811
    _, engine = novel_app
    asset = {"id": "postman", "type": "character", "name": "邮差", "description": "圆帽"}
    profile = {"style": "ink"}
    key = novel_render.fingerprint([asset["id"], novel_render.design_key(asset, profile)])
    candidates = [
        ("established", "canon", "original", "published"),
        ("translation", "canon", "other", "published"),
        ("alternate", "fork", "original", "published"),
        ("draft", "canon", "original", "draft"),
    ]
    with Session(engine, expire_on_commit=False) as db:
        for branch in ("canon", "fork"):
            db.add(Branch(id=branch, name=branch, project_id="overlord"))
        for edition in ("original", "other"):
            db.add(NovelSeries(id=edition, title=edition))
            db.add(NovelAdaptation(id=edition, project_id="overlord", payload={}))
        for number, (eid, branch, edition, status) in enumerate(candidates, 1):
            db.add(Episode(id=eid, project_id="overlord", branch_id=branch, number=number, status=status))
            db.add(NovelContinuationEpisode(episode_id=eid, plan_id=edition, series_id=edition))
            db.add(
                EpisodeMemory(
                    episode_id=eid,
                    type="continuation_designs",
                    content={key: {"id": key, "image_path": eid + ".png", "meta": {}}},
                )
            )
        db.add(Episode(id="next", project_id="overlord", branch_id="canon", number=5, parent_episode_id="established"))
        db.add(NovelContinuationEpisode(episode_id="next", plan_id="original", series_id="original"))
        db.commit()
        load = Mock(return_value=png("blue"))
        monkeypatch.setattr(storage_service, "get_object_bytes", load)
        backend = SimpleNamespace(generate=AsyncMock())
        image_id, _ = asyncio.run(
            novel_render.continuation_design_image(
                AsyncSessionAdapter(db),
                db.get(Episode, "next"),
                "run",
                backend,
                asset,
                profile,
                None,
                [],
            )
        )
        assert image_id == key and load.call_args.args[-1] == "established.png"
        backend.generate.assert_not_called()
