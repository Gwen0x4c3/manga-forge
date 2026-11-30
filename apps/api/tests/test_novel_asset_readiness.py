from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import Session
from test_novel_source import novel_app  # noqa: F401

from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.novel import NovelChapter, NovelFinding, NovelParagraph, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.routers.assets import router as asset_router
from app.routers.novel_render import router as novel_render_router
from app.services import storage_service


def test_readiness_tracks_evidence_and_panel_choices(novel_app, monkeypatch):  # noqa: F811
    api, engine = novel_app
    api.include_router(novel_render_router, prefix="/api/v1/novels")
    api.include_router(asset_router, prefix="/api/v1/projects")
    monkeypatch.setattr(storage_service, "upload_file", lambda *args, **kwargs: None)

    def finding(asset_id, kind, paragraph, locked):
        return {
            "id": asset_id, "asset_id": asset_id, "kind": kind, "type": kind, "name": asset_id,
            "description": "Part of the escape", "lock_design": locked, "locked": locked,
            "paragraph_numbers": [paragraph], "appearances": {"chapter": [paragraph]},
        }

    lead = finding("lead", "character", 1, True)
    book = finding("guide", "character", 1, True)
    regional = finding("tower", "location", 2, True)
    incidental = finding("stool", "item", 1, False)
    global_only = finding("crown", "item", 3, True)
    offstage = finding("classmate", "character", 1, False)
    findings = [lead, book, regional, incidental, global_only, offstage]
    first_source = {"chapter_id": "chapter", "start": 1, "end": 1}

    with Session(engine) as session:
        session.add_all([
            Branch(id="main", project_id="overlord", name="main", is_default=True),
            NovelSeries(id="overlord", title="Fixture"),
            NovelVolume(id="volume", title="Fixture", number=1, series_id="overlord", source_hash="source"),
            NovelChapter(
                id="chapter", volume_id="volume", number=1, title="Fixture", analysis_status="completed",
                analysis={"findings": findings, "scenes": []},
            ),
            Episode(id="episode", project_id="overlord", branch_id="main", number=1, source="novel"),
            NovelAdaptation(
                id="plan", project_id="overlord",
                payload={
                    "episodes": [{"sources": [first_source], "episode_id": "episode"}],
                    "assets": findings,
                    "visual_profile": {},
                },
            ),
        ])
        for paragraph in range(1, 4):
            session.add(NovelParagraph(chapter_id="chapter", number=paragraph, text="An escape from the tower."))
        for entry in findings:
            session.add(
                Asset(id=entry["id"], project_id="overlord", name=entry["name"], type=entry["type"])
            )
        session.add(NovelFinding(series_id="overlord", asset_id="classmate", name="classmate", name_key="classmate",
                                 kind="character", description="被同学提及", evidence=[
                                     {"chapter_id": "chapter", "paragraph_number": 1, "description": "本人未出场"},
                                 ]))
        session.add(Asset(
            id="restored", project_id="overlord", name="Traveler", type="character",
            tags={"novel_source_appearances": {"chapter": [2]}},
        ))
        session.add(AssetImage(
            id="book-image", asset_id="guide", kind="reference", image_path="original.png",
            meta={"source": "novel_illustration", "source_chapter_id": "chapter", "source_paragraph_number": 1},
        ))
        session.commit()

    client = TestClient(api)
    novels = "/api/v1/novels"
    planned = f"{novels}/series/overlord/plans/plan/episodes/0/asset-readiness"
    chapter = client.get(f"{novels}/chapters/chapter/asset-readiness").json()
    assert chapter["basis"] == "chapter"
    assert {item["asset_id"] for item in chapter["suggestions"]} == {"lead", "tower", "crown", "restored"}
    outline = client.get(planned).json()
    assert outline["basis"] == "outline"
    assert [item["asset_id"] for item in outline["suggestions"]] == ["lead", "stool"]
    assert outline["suggestions"][0]["issues"] == ["missing_reference", "missing_visual_details"]

    panel = {"panel_id": "p1", "novel_asset_ids": ["lead", "guide"], "source_refs": [first_source], "prompt": "Escape"}
    board = {"pages": [{"panels": [panel]}], "novel_visual_profile": {}, "novel_assets": findings}
    draft = f"{novels}/episodes/episode/asset-readiness"
    preview = f"{novels}/episodes/episode/render-preview"
    result = client.post(draft, json={"storyboard": board})
    assert result.status_code == 200, result.text
    assert result.json()["basis"] == "storyboard"
    lead_gap, = result.json()["suggestions"]
    assert lead_gap["asset_id"] == "lead"
    assert lead_gap["priority"] == "high"
    assert lead_gap["panel_ids"] == ["p1"]

    panel["novel_asset_ids"] = ["classmate"]
    visible = client.post(draft, json={"storyboard": board}).json()["suggestions"]
    assert [item["asset_id"] for item in visible] == ["classmate"]
    panel["novel_asset_ids"] = ["lead", "guide"]

    panel["novel_reference_assets"] = [{"asset_id": "lead", "image_id": None, "role": "identity"}]
    lead_gap, = client.post(draft, json={"storyboard": board}).json()["suggestions"]
    assert lead_gap["reference_status"] == "pending_design"
    assert lead_gap["issues"] == ["missing_visual_details"]

    patch = client.patch(
        f"{novels}/series/overlord/assets/lead/visual-details",
        json={"description": "Black braid and red cloak", "visual_tags": [" gold clasp ", "gold clasp"],
              "acting_notes": " Blushes when caught off guard "},
    )
    assert patch.status_code == 200, patch.text
    assert patch.json()["visual_tags"] == ["gold clasp"]
    assert patch.json()["acting_notes"] == "Blushes when caught off guard"
    assert next(a for a in client.get(planned).json()["suggestions"] if a["asset_id"] == "lead")[
        "acting_notes"
    ] == patch.json()["acting_notes"]

    file = BytesIO()
    Image.new("RGB", (4, 4)).save(file, format="PNG")
    upload = client.post(
        "/api/v1/projects/assets/lead/images",
        files={"file": ("lead.png", file.getvalue())},
        data={"source_note": "User reference"},
    )
    assert upload.status_code == 201, upload.text
    image_id = upload.json()["id"]
    planned_preview = client.post(preview, json={"storyboard": board}).json()["panels"][0]
    assert planned_preview["references"][0]["pending"]
    assert "Black braid and red cloak, gold clasp" in planned_preview["prompt"]
    assert "Blushes" not in planned_preview["prompt"]
    del panel["novel_reference_assets"]
    panel_preview = client.post(preview, json={"storyboard": board}).json()["panels"][0]
    assert {ref["image_id"] for ref in panel_preview["references"]} == {image_id, "book-image"}
    assert client.post(draft, json={"storyboard": board}).json()["suggestions"] == []
    assert [item["asset_id"] for item in client.get(planned).json()["suggestions"]] == ["stool"]

    # Once there is a storyboard, check what the panels use instead of everything in the source cut.
    panel["novel_asset_ids"] = ["stool"]
    with Session(engine) as session:
        session.add(EpisodeMemory(episode_id="episode", type="storyboard_json", content=board))
        session.commit()
    saved = client.get(planned).json()
    assert saved["basis"] == "storyboard"
    stool_gap, = saved["suggestions"]
    assert stool_gap["asset_id"] == "stool"
    assert stool_gap["panel_ids"] == ["p1"]
    assert stool_gap["reference_prompt"]
