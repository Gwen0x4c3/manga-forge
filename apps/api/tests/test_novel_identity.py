import pytest
from app.database import Base
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generated_image import GeneratedImage
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelFinding, NovelIllustration, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.models.project import Project
from app.schemas.asset import AssetMergeRequest, AssetUpdate
from app.schemas.novel_adaptation import PanelRenderEdits
from app.services.asset_service import merge_assets, update_asset
from app.services.novel_adaptation import plan_key
from app.services.novel_asset_details import refresh_visual_details
from app.services.novel_identity import merge_novel_characters
from app.services.novel_understanding import finding_key, save_findings
from fastapi import HTTPException
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter


def evidence(number, description):
    return {
        "volume_number": 1, "chapter_number": 1, "paragraph_number": number, "chapter_id": "chapter",
        "start_offset": 0, "end_offset": len(description), "quote": description, "description": description,
    }


def extraction(asset_id, name, number, *, locked=False):
    return {
        "kind": "character", "asset_id": asset_id, "name": name, "description": f"Description {number}",
        "evidence": [evidence(number, f"Description {number}")], "paragraph_numbers": [number], "lock_design": locked,
    }


@pytest.fixture
def identity_db():
    engine = create_engine("sqlite://")

    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as session:
        session.add(Project(id="series", title="Novel"))
        session.flush()
        session.add_all([
            NovelSeries(id="series", title="Novel"),
            Branch(id="branch", project_id="series", name="main"),
            Asset(id="target", project_id="series", type="character", name="阿米娅", description="正式人物"),
            Asset(id="source", project_id="series", type="character", name="神秘少年",
                  description="已观察到的外观",
                  tags={"aliases": ["旅人"], "novel_source_appearances": {"chapter": [3]}}),
            Asset(id="other", project_id="series", type="character", name="神秘少年的朋友"),
            Asset(id="outfit", project_id="series", type="outfit", name="长袍", parent_asset_id="source"),
        ])
        session.flush()
        session.add_all([
            NovelVolume(id="volume", series_id="series", number=1, title="Volume", source_hash="hash"),
            Episode(id="episode", project_id="series", branch_id="branch", number=1, source="novel"),
            AssetImage(id="source-image", asset_id="source", kind="reference", image_path="source.png",
                       meta={"manual_primary": True, "is_primary": True}),
            AssetImage(id="target-image", asset_id="target", kind="reference", image_path="target.png",
                       meta={"manual_primary": True, "is_primary": True}),
        ])
        session.flush()
        findings = [
            extraction("source", "神秘少年", 1), extraction("target", "阿米娅", 2, locked=True),
            extraction("other", "神秘少年的朋友", 3),
        ]
        for item in findings:
            session.add(NovelFinding(
                id=f"{item['asset_id']}-finding", series_id="series", kind="character", name=item["name"],
                name_key=finding_key("character", item["name"])[1], asset_id=item["asset_id"],
                description=item["description"], evidence=item["evidence"], lock_design=item["lock_design"],
            ))
        session.add(NovelChapter(
            id="chapter", volume_id="volume", number=1, title="Chapter", analysis_status="completed",
            analysis={"findings": findings, "summary": "原剧情", "scenes": [{"title": "原场景"}]},
        ))
        session.flush()
        session.add(NovelIllustration(
            id="picture", chapter_id="chapter", position=1, filename="source.png", mime_type="image/png",
            object_key="source.png", digest="digest", status="assigned", assignment="manual",
            asset_id="source", asset_image_id="source-image",
            suggestions=[{"asset_id": "source", "name": "神秘少年", "confidence": 0.9},
                         {"asset_id": "target", "name": "阿米娅", "confidence": 0.8}],
        ))
        catalog = [
            {"id": "source", "name": "神秘少年", "type": "character", "description": "旧描述",
             "appearances": {"chapter": [1, 2]}, "locked": True},
            {"id": "target", "name": "阿米娅", "type": "character", "description": "设计描述",
             "appearances": {"chapter": [2, 3]}, "locked": False},
        ]
        plan = {"assets": catalog, "chapter_ids": ["chapter"], "pages_per_episode": 1, "episodes": [],
                "visual_profile": {}}
        session.add(NovelAdaptation(id="plan", project_id="series", payload={**plan, "plan_key": plan_key(plan)}))
        session.add(EpisodeMemory(
            id="board", episode_id="episode", type="storyboard_json",
            content={"novel_assets": catalog, "pages": [{"panels": [{
                "novel_asset_ids": ["source", "target", "other"],
                "novel_reference_assets": [{"asset_id": "source", "image_id": "source-image"},
                                           {"asset_id": "target", "image_id": "target-image"}],
            }]}]},
        ))
        session.commit()
        yield session
    engine.dispose()


@pytest.mark.asyncio
async def test_manual_merge_keeps_canonical_id_and_remaps_source_memory(identity_db):
    db = AsyncSessionAdapter(identity_db)
    merged = await merge_assets(db, "series", AssetMergeRequest(
        source_asset_ids=["source", "target"], target_name="阿米娅",
    ))
    assert merged.id == "target"
    assert merged.tags["aliases"] == ["神秘少年", "旅人"]
    assert merged.tags["novel_source_appearances"] == {"chapter": [3]}
    assert merged.image_count == 2
    assert identity_db.get(Asset, "source") is None
    assert identity_db.get(Asset, "outfit").parent_asset_id == "target"
    assert identity_db.get(AssetImage, "source-image").asset_id == "target"
    assert not identity_db.get(AssetImage, "source-image").meta["manual_primary"]
    assert identity_db.get(AssetImage, "target-image").meta["manual_primary"]

    picture = identity_db.get(NovelIllustration, "picture")
    assert (picture.asset_id, picture.asset_image_id) == ("target", "source-image")
    assert picture.suggestions == [{"asset_id": "target", "name": "阿米娅", "confidence": 0.9}]
    findings = list(identity_db.scalars(select(NovelFinding).order_by(NovelFinding.name)))
    assert {row.asset_id for row in findings} == {"target", "other"}
    canonical = next(row for row in findings if row.asset_id == "target")
    assert canonical.id == "target-finding"
    assert canonical.description == "Description 2"
    assert [point["paragraph_number"] for point in canonical.evidence] == [1, 2]
    assert canonical.lock_design

    analysis = identity_db.get(NovelChapter, "chapter").analysis
    item, other = analysis["findings"]
    assert item["name"] == "阿米娅"
    assert item["paragraph_numbers"] == [1, 2]
    assert item["description"] == "Description 2"
    assert other["name"] == "神秘少年的朋友"
    assert analysis["scenes"] == [{"title": "原场景"}]

    plan = identity_db.get(NovelAdaptation, "plan").payload
    assert [item["id"] for item in plan["assets"]] == ["target"]
    assert plan["assets"][0]["appearances"] == {"chapter": [1, 2, 3]}
    assert plan["assets"][0]["locked"]
    assert plan["plan_key"] == plan_key(plan)
    board = identity_db.get(EpisodeMemory, "board").content
    panel = board["pages"][0]["panels"][0]
    assert panel["novel_asset_ids"] == ["target", "other"]
    choice, = PanelRenderEdits.model_validate(panel).novel_reference_assets
    assert (choice.asset_id, choice.image_id) == ("target", "target-image")


@pytest.mark.asyncio
async def test_manual_alias_binding_preserves_other_tags_and_updates_draft_catalog(identity_db):
    db = AsyncSessionAdapter(identity_db)
    actor = identity_db.get(Asset, "source")
    await update_asset(db, actor, AssetUpdate(aliases=[" 旅人 ", "青羽", "青羽", "神秘少年"]))
    assert actor.tags == {"aliases": ["旅人", "青羽"], "novel_source_appearances": {"chapter": [3]}}
    draft = await refresh_visual_details(db, "series", [{"id": "source", "aliases": ["旧草稿"]}])
    assert draft[0]["aliases"] == ["旅人", "青羽"]
    with pytest.raises(HTTPException, match="独立人物档案"):
        await update_asset(db, actor, AssetUpdate(aliases=["阿米娅"]))


@pytest.mark.asyncio
@pytest.mark.parametrize(("quotes", "aliases", "previous", "other_name", "should_merge"), [
    (["你该向青山同学学习。", "青山遥。"], [], [], None, True),
    (["我喊住了青山。", "青山遥停下脚步。"], [], ["青山"], None, True),
    (["青山的全名是青山遥。"], ["青山"], [], None, True),
    (["青山遥停下脚步。"], ["青山"], ["青山"], None, False),
    (["青山和青山遥一起进门。"], ["青山"], ["青山"], None, False),
    (["去青山公园见面。", "青山遥停下脚步。"], ["青山"], [], None, False),
    (["这是青山同学的妹妹。", "青山遥。"], [], [], None, False),
    (["你该向青山同学学习。", "青山遥。"], ["青山"], ["青山"], "青山葵", False),
])
async def test_surname_reveal_requires_independent_unambiguous_evidence(
    identity_db, quotes, aliases, previous, other_name, should_merge,
):
    db = AsyncSessionAdapter(identity_db)
    early = extraction(None, "青山", 1)
    await save_findings(db, "series", {"findings": [early]})
    identity_db.commit()
    original_id = early["asset_id"]

    found = extraction(None, "青山遥", 10)
    found.update(evidence=[evidence(10 + i * 4, text) for i, text in enumerate(quotes)],
                 aliases=aliases, previous_names=previous)
    entries = [found]
    if other_name:
        entries.append(extraction(None, other_name, 20))
    await save_findings(db, "series", {"findings": entries})
    identity_db.commit()
    actor = identity_db.get(Asset, found["asset_id"])
    assert actor.name == "青山遥"
    assert (actor.id == original_id) == should_merge
    assert ("青山" in (actor.tags or {}).get("aliases", [])) == should_merge
    if should_merge:
        later = extraction(None, "青山", 30)
        await save_findings(db, "series", {"findings": [later]})
        assert (later["asset_id"], later["name"]) == (original_id, actor.name)
    else:
        assert identity_db.get(Asset, original_id).name == "青山"


@pytest.mark.asyncio
async def test_shared_surname_is_left_unresolved_when_another_family_member_appears(identity_db):
    db = AsyncSessionAdapter(identity_db)
    identity_db.add(Asset(project_id="series", type="character", name="青山遥", tags={"aliases": ["青山"]}))
    identity_db.commit()
    short = extraction(None, "青山", 1)
    sibling = extraction(None, "青山葵", 2)
    await save_findings(db, "series", {"findings": [short, sibling]})
    assert short["asset_id"] is None and short["identity_unresolved"]
    assert sibling["asset_id"] and identity_db.get(Asset, sibling["asset_id"]).name == "青山葵"


@pytest.mark.asyncio
async def test_name_promotion_keeps_id_and_can_be_rolled_back(identity_db):
    db = AsyncSessionAdapter(identity_db)
    promoted = await merge_novel_characters(
        db, "series", "source", [], target_name="雷恩", target_description="正式姿态",
    )
    assert (promoted.id, promoted.name) == ("source", "雷恩")
    assert set(promoted.tags["aliases"]) == {"神秘少年", "旅人"}
    finding = identity_db.get(NovelFinding, "source-finding")
    assert finding.name == "雷恩"
    assert finding.description == "正式姿态"
    assert finding.name_key == finding_key("character", "雷恩")[1]
    identity_db.rollback()
    assert identity_db.get(Asset, "source").name == "神秘少年"
    assert identity_db.get(NovelFinding, "source-finding").name == "神秘少年"
    assert identity_db.get(NovelIllustration, "picture").suggestions[0]["name"] == "神秘少年"


@pytest.mark.asyncio
async def test_merge_remaps_pending_render_and_preserves_image_receipt(identity_db):
    board = identity_db.get(EpisodeMemory, "board").content
    identity_db.add_all([
        GenerationRun(id="queued", episode_id="episode", stage="render", status="queued",
                      params={"storyboard_snapshot": board}),
        GenerationRun(id="unrelated", episode_id="episode", stage="render", status="running",
                      params={"storyboard_snapshot": {"novel_assets": [{"id": "other"}]}}),
    ])
    identity_db.flush()
    identity_db.add(GeneratedImage(
        id="receipt", episode_id="episode", generation_run_id="queued", image_path="made.png",
        meta={"reference_asset_ids": ["source", "target"], "reference_image_ids": ["source-image", "target-image"]},
    ))
    identity_db.commit()

    await merge_novel_characters(AsyncSessionAdapter(identity_db), "series", "target", ["source"])
    identity_db.commit()
    snapshot = identity_db.get(GenerationRun, "queued").params["storyboard_snapshot"]
    assert snapshot["pages"][0]["panels"][0]["novel_asset_ids"] == ["target", "other"]
    assert identity_db.get(GeneratedImage, "receipt").meta == {
        "reference_asset_ids": ["target"], "reference_image_ids": ["source-image", "target-image"],
    }


@pytest.mark.asyncio
async def test_scoped_conflict_leaves_caller_transaction_unchanged(identity_db):
    identity_db.add(GenerationRun(
        id="active", episode_id="episode", stage="novel_adapt", status="running", params={"plan_id": "plan"},
    ))
    identity_db.commit()
    with pytest.raises(HTTPException) as exc:
        await merge_novel_characters(AsyncSessionAdapter(identity_db), "series", "target", ["source"])
    assert exc.value.status_code == 409
    identity_db.commit()
    assert identity_db.get(Asset, "source") is not None
    assert identity_db.get(NovelFinding, "source-finding") is not None
    assert identity_db.get(AssetImage, "source-image").asset_id == "source"
