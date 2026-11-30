import asyncio
import io
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.database import Base
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generated_image import GeneratedImage
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelParagraph, NovelSeries, NovelVolume
from app.models.project import Project
from app.routers import novel_adaptation as routes
from app.routers.novel_render import update_asset_visual_details
from app.schemas.novel_adaptation import AssetVisualDetails, PlanEdit, PlanRequest, VisualProfile
from app.services import novel_render, novel_storyboard, render_agent, storage_service
from app.services.novel_adaptation import validate_edit
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter

from workers.tasks import novel_adaptation as worker


@pytest.mark.asyncio
async def test_auto_serial_preview_edits_and_worker_use_the_same_page_counts(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as session:
        db = AsyncSessionAdapter(session)
        db.add_all([
            Project(id="p", title="样书"), Branch(id="b", project_id="p", name="main", is_default=True),
            NovelSeries(id="p", title="样书"),
            NovelVolume(id="v", series_id="p", title="卷一", number=1, source_hash="v"),
        ])
        for i, length in enumerate((20, 20, 200), 1):
            scenes = [{"paragraph_numbers": [1, 55], "title": "转场"}] if i == 3 else []
            db.add(NovelChapter(id=str(i), volume_id="v", number=i, title=str(i),
                                analysis_status="completed", analysis={"scenes": scenes}))
            db.add_all([
                NovelParagraph(chapter_id=str(i), number=n, text="山" * 99 + "。") for n in range(1, length + 1)
            ])
        await db.commit()
        with pytest.raises(HTTPException, match="合并相邻正文"):
            await routes.create_plan("p", PlanRequest(chapter_ids=["1"]), db)

        request = PlanRequest(chapter_ids=["3", "1", "2"])
        plan = await routes.create_plan("p", request, db)
        assert (await routes.create_plan("p", request, db))["id"] == plan["id"]
        a, b = deepcopy(plan["episodes"])
        assert [r["chapter_id"] for r in a["sources"]] == ["1", "2", "3"]
        assert (a["sources"][-1]["end"], b["sources"][0]["start"]) == (55, 56)
        assert [a["page_count"], b["page_count"]] == [32, 48]

        a["sources"][-1]["end"], b["sources"][0]["start"] = 70, 71
        edited = await routes.edit_plan("p", plan["id"], PlanEdit(episodes=[a, b], assets=[]), db)
        assert [ep["page_count"] for ep in edited["episodes"]] == [37, 43]
        monkeypatch.setattr("app.routers.generation.celery_client.send_task", Mock())
        monkeypatch.setattr(routes, "ensure_llm_configured", lambda: None)
        monkeypatch.setattr("app.core.llm.get_active_model", lambda *args: "fixture")
        group_numbers = []

        async def draw(episode, run, spec, page_plan, group, index, previous, language, **kwargs):
            assert page_plan["pages_per_episode"] == 43
            assert page_plan["visual_profile"]["style_preset"] == "manga_ink"
            assert language == "zh-CN"
            if index > 1:
                assert previous["recent_layouts"] == ["splash"] * min(3, index - 1)
            group_numbers.extend(p.number for p, _ in group)
            return {"page_number": index, "layout": "splash", "panels": [
                {"panel_id": f"{index}-1", "scene": "山道", "source_refs": [], "novel_asset_ids": []},
            ]}

        monkeypatch.setattr(novel_storyboard, "draw_script_page", draw)
        await routes.put_profile("p", VisualProfile(style_preset="manga_ink", output_language="en"), db)
        queued = await routes.generate("p", plan["id"], 1, False, db)
        await routes.put_profile("p", VisualProfile(style_preset="anime_key_visual"), db)
        await worker.produce_with_db(db, queued["run_id"])
        run = await db.get(GenerationRun, queued["run_id"])
        assert run.params["pages_completed"] == run.params["page_count"] == 43
        assert group_numbers == list(range(71, 201))
        board = await novel_storyboard.generation_service.get_latest_storyboard(db, queued["episode_id"])
        assert [page["page_number"] for page in board.content["pages"]] == list(range(1, 44))
        render = await routes.generate("p", plan["id"], 1, True, db, storyboard_memory_id=board.id)
        params = (await db.get(GenerationRun, render["run_id"])).params
        assert params["page_count"] == len(params["storyboard_snapshot"]["pages"]) == 43
        assert params["storyboard_snapshot"]["novel_visual_profile"]["style_preset"] == "manga_ink"
    engine.dispose()


def test_cross_volume_adaptation_render_retry_and_shared_design(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    remote = Mock()
    encoded_page = io.BytesIO()
    Image.new("RGB", (512, 720), "white").save(encoded_page, "PNG")
    remote.generate = AsyncMock(return_value=SimpleNamespace(image_data=encoded_page.getvalue(), meta={}, seed=None))
    objects = {}
    monkeypatch.setattr(render_agent, "get_image_backend", lambda **kw: remote)
    monkeypatch.setattr(
        novel_render, "resolve_role_config", lambda role: SimpleNamespace(provider_key="test", model="fixture")
    )
    monkeypatch.setattr(
        storage_service, "upload_file", lambda bucket, path, data, *a, **kw: objects.update({path: data})
    )
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda bucket, path: objects.get(path))
    dispatch = Mock()
    monkeypatch.setattr("app.routers.generation.celery_client.send_task", dispatch)
    monkeypatch.setattr(routes, "ensure_llm_configured", lambda: None)
    monkeypatch.setattr("app.core.llm.get_active_model", lambda *args: "fixture")
    page_mock = Mock()

    async def script(episode, run, spec, plan, group, i, previous, language, **kwargs):
        assert language == "zh-CN"
        page_mock(episode.id, i)
        paragraph = group[0][0]
        return {
            "page_number": i,
            "layout": "splash",
            "panels": [
                {
                    "panel_id": f"{i}-1",
                    "prompt": "Ink drawing",
                    "scene": "Meeting",
                    "dialogue": [],
                    "novel_asset_ids": ["ainz"],
                    "source_refs": [
                        {"chapter_id": paragraph.chapter_id, "start": paragraph.number, "end": paragraph.number}
                    ],
                }
            ],
        }

    monkeypatch.setattr(novel_storyboard, "draw_script_page", script)
    layout = AsyncMock()
    monkeypatch.setattr("workers.tasks.layout._layout_episode_with_db", layout)

    async def exercise(db):
        db.add_all(
            [
                Project(id="p", title="Overlord", language="ja"),
                Branch(id="branch", project_id="p", name="main", is_default=True),
                NovelSeries(id="p", title="Overlord"),
                Asset(id="ainz", project_id="p", type="character", name="Ainz"),
            ]
        )
        for i in (1, 2):
            ident = f"chapter{i}"
            db.add(NovelVolume(id=f"volume{i}", title="Arc", number=i, series_id="p", source_hash=str(i)))
            finding = {
                "asset_id": "ainz",
                "name": "Ainz",
                "description": "skeletal mage",
                "kind": "character",
                "paragraph_numbers": [1, 2],
                "lock_design": True,
            }
            db.add(
                NovelChapter(
                    id=ident,
                    volume_id=f"volume{i}",
                    title=f"chapter {i}",
                    number=1,
                    analysis_status="completed",
                    analysis={"findings": [finding], "scenes": []},
                )
            )
            for j in (1, 2):
                db.add(NovelParagraph(chapter_id=ident, number=j, text="Ainz crosses the hall."))
        await db.commit()
        await routes.put_profile("p", VisualProfile(color_mode="limited", image_backend="codex_imagegen"), db)
        plan = await routes.create_plan(
            "p", PlanRequest(chapter_ids=["chapter2", "chapter1"], episode_count=2, pages_per_episode=1), db
        )
        duplicate = await routes.create_plan(
            "p", PlanRequest(chapter_ids=["chapter1", "chapter2"], episode_count=2, pages_per_episode=1), db
        )
        assert duplicate["id"] == plan["id"]
        assert plan["chapter_ids"] == ["chapter1", "chapter2"]
        assert [a["id"] for a in plan["assets"]] == ["ainz"]
        merged = {**plan["episodes"][0], "sources": plan["limits"]}
        assert len(validate_edit(plan, PlanEdit(episodes=[merged], assets=plan["assets"]))["episodes"]) == 1
        invalid = {**merged, "sources": [{"chapter_id": "chapter1", "start": 1, "end": 999999}]}
        with pytest.raises(HTTPException):
            validate_edit(plan, PlanEdit(episodes=[invalid], assets=plan["assets"]))
        # Clicking the second episode first preserves reading order, and duplicate clicks reuse a run.
        second = await routes.generate("p", plan["id"], 1, True, db)
        assert second == await routes.generate("p", plan["id"], 1, True, db)
        assert dispatch.call_count == 1
        layout.side_effect = RuntimeError("layout temporarily unavailable")
        with pytest.raises(RuntimeError, match="temporarily"):
            await worker.produce_with_db(db, second["run_id"])
        layout.side_effect = None
        retry = await routes.generate("p", plan["id"], 1, True, db)
        assert retry["episode_id"] == second["episode_id"] and retry["run_id"] != second["run_id"]
        await worker.produce_with_db(db, retry["run_id"])
        assert remote.generate.await_count == 2 and page_mock.call_count == 1
        first = await routes.generate("p", plan["id"], 0, True, db)
        # A re-delivered parent job should resume its existing child, including its run history.
        parent = await db.get(GenerationRun, first["run_id"])
        interrupted = await worker.stage_run(db, parent, "render")
        interrupted.status = "running"
        await db.commit()
        await worker.produce_with_db(db, first["run_id"])
        assert (await worker.stage_run(db, parent, "render")).id == interrupted.id
        assert interrupted.status == "succeeded"
        assert "current_page_request" not in interrupted.params
        assert (await db.get(Episode, first["episode_id"])).number < (
            await db.get(Episode, second["episode_id"])
        ).number
        assert len((await db.scalars(select(AssetImage))).all()) == 1
        assert page_mock.call_count == 2 and remote.generate.await_count == 3 and layout.await_count == 3
        assert remote.generate.await_args.kwargs["context"]["require_reference_images"]
        images = (await db.scalars(select(GeneratedImage))).all()
        assert images[-1].meta["submitted_prompt"] == remote.generate.await_args.kwargs["prompt"]
        assert images[-1].meta["submitted_negative_prompt"] == remote.generate.await_args.kwargs["negative_prompt"]
        assert images[0].meta["reference_image_ids"] == images[1].meta["reference_image_ids"]
        assert images[0].meta["source_refs"] != images[1].meta["source_refs"]
        assert (await routes.generate("p", plan["id"], 0, True, db))["status"] == "succeeded"
        assert dispatch.call_count == 3
        # A book illustration, identified after the original render, supersedes a generated design.
        for i in (1, 2):
            jpg = f"books/original-{i}.jpg"
            objects[jpg] = f"real original {i}".encode()
            db.add(
                AssetImage(
                    id=f"original-{i}",
                    asset_id="ainz",
                    kind="reference",
                    image_path=jpg,
                    meta={
                        "source": "novel_illustration",
                        "source_chapter_id": f"chapter{i}",
                        "source_paragraph_number": 1,
                        "assignment": "vision",
                        "confidence": 0.97,
                    },
                )
            )
        await db.commit()
        first_episode = await db.get(Episode, first["episode_id"])
        board_row = await db.scalar(
            select(EpisodeMemory).where(
                EpisodeMemory.episode_id == first_episode.id,
                EpisodeMemory.type == "storyboard_json",
            )
        )
        board = board_row.content
        board["novel_assets"][0]["locked"] = False

        async def repaint():
            return await render_agent.run_render_agent(
                db, first_episode, board, interrupted.id, None, None, "1024x1024"
            )

        await repaint()
        assert remote.generate.await_count == 4
        original, layout_guide = remote.generate.await_args.kwargs["reference_images"]
        assert original == (b"real original 1", "image/jpeg")
        assert layout_guide[1] == "image/png"
        assert len((await db.scalars(select(AssetImage))).all()) == 3
        board["novel_visual_profile"]["output_language"] = "en"
        board["pages"][0]["panels"][0]["dialogue"] = [{"speaker": "", "text": "Translated caption"}]
        await repaint()
        assert remote.generate.await_count == 4
        confirmed_panel = board["pages"][0]["panels"][0]
        confirmed_panel["prompt"] = "Confirmed scene"
        confirmed_panel["novel_reference_assets"] = [{"asset_id": "ainz", "image_id": "original-2"}]
        confirmed = await novel_storyboard.generation_service.save_storyboard(db, first_episode.id, board)
        await update_asset_visual_details(
            "p", "ainz", AssetVisualDetails(description="Black robe with a red clasp"), db,
        )
        queued = await routes.generate("p", plan["id"], 0, True, db, storyboard_memory_id=confirmed.id)
        assert queued["run_id"] != first["run_id"]

        await update_asset_visual_details(
            "p", "ainz", AssetVisualDetails(description="Later design with a white cloak"), db,
        )
        confirmed_panel["prompt"] = "Later draft"
        await novel_storyboard.generation_service.save_storyboard(db, first_episode.id, board)
        await worker.produce_with_db(db, queued["run_id"])
        draw = remote.generate.await_args.kwargs
        assert "Confirmed scene\n" in draw["prompt"]
        assert "Black robe with a red clasp" in draw["prompt"]
        assert "Later design" not in draw["prompt"]
        assert draw["reference_images"][0] == (b"real original 2", "image/jpeg")
        assert len(draw["reference_images"]) == 2
        composed_board = layout.await_args.kwargs["storyboard"]
        assert composed_board["pages"][0]["panels"][0]["prompt"] == "Confirmed scene"
        assert page_mock.call_count == 2

        await db.delete(await db.get(Episode, first["episode_id"]))
        await db.commit()
        replacement = await routes.create_plan(
            "p", PlanRequest(chapter_ids=["chapter1", "chapter2"], episode_count=2, pages_per_episode=1), db
        )
        assert replacement["id"] != plan["id"]
        assert all("reserved_id" not in part for part in replacement["episodes"])

    with Session(engine, expire_on_commit=False) as session:
        asyncio.run(exercise(AsyncSessionAdapter(session)))
