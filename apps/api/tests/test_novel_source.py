"""Exercise source ingestion and persisted understanding with original Overlord sample text."""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace
from zipfile import ZipFile

import httpx
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app import database
from app.database import Base
from app.dependencies import get_db
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.novel import NovelChapter, NovelParagraph, NovelVolume
from app.models.project import Project
from app.routers import novel_source as source_routes
from app.routers.novel_source import router
from app.schemas.novel import SourceQuote
from app.services import novel_epub, novel_illustrations, novel_source, novel_understanding, storage_service
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from workers.tasks.novel_source import EarlierChapterBusyError, understand_in_order


class AsyncSessionAdapter:
    def __init__(self, session: Session):
        self.session = session

    def __getattr__(self, name):
        method = getattr(self.session, name)
        if name in {"add", "add_all"}:
            return method

        async def call(*args, **kwargs):
            return method(*args, **kwargs)

        return call


@pytest.fixture
def novel_app():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(Project(id="overlord", title="Overlord 合成样例"))
        session.commit()

    async def get_test_db():
        with Session(engine, expire_on_commit=False) as session:
            yield AsyncSessionAdapter(session)

    api = FastAPI()
    api.include_router(router, prefix="/api/v1/novels")
    api.dependency_overrides[get_db] = get_test_db
    yield api, engine
    engine.dispose()


class ModelStub:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.requests = []
        self.chat = SimpleNamespace(completions=self)
        self.started = asyncio.Event()
        self.release = asyncio.Event()
        self.release.set()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        pass

    async def create(self, **kwargs):
        self.requests.append(kwargs)
        self.started.set()
        await self.release.wait()
        payload = next(self.responses)
        if isinstance(payload, Exception):
            raise payload
        content = json.dumps(payload, ensure_ascii=False)
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])


def use_model(monkeypatch, responses):
    provider = ModelStub(responses)
    monkeypatch.setattr(novel_understanding, "get_raw_openai_client", lambda role: provider)
    monkeypatch.setattr(
        novel_understanding,
        "get_active_llm_config",
        lambda role: SimpleNamespace(model="test-main-llm", max_tokens=4096, provider_key="openai"),
    )
    monkeypatch.setattr(novel_understanding, "ensure_llm_configured", lambda role: None)
    return provider


def interpretation(text, *, name="安兹", stage="planted", description="环上的星纹会发热"):
    evidence = [{"paragraph_number": 1, "quote": text}]
    return {
        "summary": description,
        "scenes": [{"title": "观察铜环", "summary": description, "evidence": evidence}],
        "findings": [
            {
                "kind": "character", "name": name, "description": "检查铜环的魔法师",
                "lock_design": True, "evidence": evidence,
            },
            {
                "kind": "foreshadow", "name": "铜环星纹", "description": description,
                "stage": stage, "evidence": evidence,
            },
        ],
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("model_links_reveal", [True, False])
async def test_rolling_name_reveal_reuses_early_record_and_reads_bound_aliases(
    novel_app, monkeypatch, model_links_reveal,
):
    app, engine = novel_app
    unnamed = "女友（名字未揭示）"
    pages = [
        ("女友向我挥手。", unnamed, [], []),
        ("她正是我的女朋友，才川晴香。", "才川晴香", ["晴香"], [unnamed] if model_links_reveal else []),
        ("晴香翻开书。", "晴香", [], []),
        ("晴香的妹妹时雨走进来。", "时雨", [], ["晴香"]),
        ("他接到女友的电话。", "女友", [], []),
    ]
    replies = []
    for text, name, aliases, prior in pages:
        result = interpretation(text, name=name)
        char = result["findings"][0]
        char.update(aliases=aliases, previous_names=prior, description=text)
        result["findings"] = [char]
        replies.append(result)
    stub = use_model(monkeypatch, replies)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        root = "/api/v1/novels"
        await api.post(f"{root}/series", json={"project_id": "overlord"})
        result = await api.post(f"{root}/series/overlord/volumes", json={
            "text": "\n\n".join(f"# Chapter {i}\n\n{p[0]}" for i, p in enumerate(pages, 1)),
        })
        chapters = result.json()["chapters"]
        assert len(chapters) == 5
        ids = []
        for chapter in chapters:
            got = await api.post(f"{root}/chapters/{chapter['id']}/understand")
            assert got.status_code == 200, got.text
            ids.append(got.json()["analysis"]["findings"][0]["asset_id"])
        assert ids[0] == ids[1] == ids[2] != ids[3]
        assert ids[4] is None
        memory = json.loads(stub.requests[2]["messages"][1]["content"])["series_memory"]
        assert set(memory[0]["aliases"]) == {unnamed, "晴香"}
        first = (await api.get(f"{root}/chapters/{chapters[0]['id']}")).json()["analysis"]["findings"][0]
        assert first["name"] == "才川晴香" and first["evidence"][0]["quote"] == pages[0][0]
        stored = (await api.get(f"{root}/series/overlord")).json()["findings"]
        assert len(stored) == 2
        assert len(next(f for f in stored if f["asset_id"] == ids[0])["evidence"]) == 3
    with Session(engine) as session:
        assert {a.name for a in session.scalars(select(Asset))} == {"才川晴香", "时雨"}


@pytest.mark.asyncio
async def test_read_overlord_two_volumes_reuses_assets_and_tracks_payoff(novel_app, monkeypatch):
    app, engine = novel_app
    first_text = "🜂安兹发现铜环背面的星纹在发热。"
    second_text = "铜环星纹亮起，安兹认出这是开启暗门的信号。"
    stub = use_model(monkeypatch, [
        interpretation(first_text[1:]),
        interpretation(second_text, name=" 安兹 ", stage="resolved", description="星纹是暗门开启信号"),
    ])
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        series = f"{prefix}/series/overlord"
        assert (await client.post(f"{prefix}/series", json={"project_id": "overlord"})).status_code == 201
        assert len((await client.get(f"{prefix}/series")).json()) == 1

        existing = Asset(project_id="overlord", name="安兹", type="character", description="手工设计图说明")
        with Session(engine, expire_on_commit=False) as session:
            session.add(existing)
            session.commit()

        first = await client.post(
            f"{series}/volumes",
            files={"file": ("overlord-volume-1.md", f"\ufeff# 第一章 纳萨力克\r\n\r\n{first_text}".encode())},
        )
        assert first.status_code == 201
        duplicate = await client.post(
            f"{series}/volumes", json={"text": f"# 第一章 纳萨力克\n\n{first_text}\n", "number": 99},
        )
        assert duplicate.json()["id"] == first.json()["id"]
        assert duplicate.json()["number"] == 1

        second = await client.post(
            f"{series}/volumes",
            json={"text": f"Chapter I: The Hidden Gate\n\n{second_text}\n\nChapter II: The Search\n\n走廊空无一人。"},
        )
        assert second.status_code == 201
        assert [chapter["title"] for chapter in second.json()["chapters"]] == [
            "Chapter I: The Hidden Gate", "Chapter II: The Search",
        ]
        first_id = first.json()["chapters"][0]["id"]
        second_id = second.json()["chapters"][0]["id"]

        understood = await client.post(f"{prefix}/chapters/{first_id}/understand")
        assert understood.status_code == 200, understood.text
        chapter = understood.json()
        assert chapter["analysis_status"] == "completed"
        assert chapter["paragraph_count"] == 1
        quote = chapter["analysis"]["scenes"][0]["evidence"][0]
        assert quote["paragraph_id"] == chapter["paragraphs"][0]["id"]
        assert quote["start_offset"] == 1
        assert chapter["paragraphs"][0]["text"][quote["start_offset"]:quote["end_offset"]] == quote["quote"]

        assert (await client.post(f"{prefix}/chapters/{second_id}/understand")).status_code == 200
        assert (await client.post(f"{prefix}/chapters/{first_id}/understand")).status_code == 200
        assert len(stub.requests) == 2
        second_prompt = json.loads(stub.requests[1]["messages"][1]["content"])
        assert {item["name"] for item in second_prompt["series_memory"]} == {"安兹", "铜环星纹"}

        detail = (await client.get(series)).json()
        assert [volume["number"] for volume in detail["volumes"]] == [1, 2]
        character, clue = detail["findings"]
        assert character["asset_id"] == existing.id
        assert character["lock_design"] is True
        assert [item["chapter_id"] for item in character["evidence"]] == [first_id, second_id]
        assert [item["stage"] for item in clue["evidence"]] == ["planted", "resolved"]
        assert [item["description"] for item in clue["evidence"]] == ["环上的星纹会发热", "星纹是暗门开启信号"]
        with Session(engine) as session:
            assert [(row.id, row.description) for row in session.scalars(select(Asset))] == [
                (existing.id, "手工设计图说明"),
            ]


@pytest.mark.asyncio
async def test_failed_extraction_does_not_write_findings_and_can_retry(novel_app, monkeypatch):
    app, _ = novel_app
    stub = use_model(monkeypatch, [
        interpretation("原文中没有这句"),
        interpretation("这句也不存在"),
        interpretation("铜环在暗处发光。"),
    ])
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        series = f"{prefix}/series/overlord"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        volume = await client.post(f"{series}/volumes", json={"text": "铜环在暗处发光。"})
        chapter_id = volume.json()["chapters"][0]["id"]
        path = f"{prefix}/chapters/{chapter_id}"
        response = await client.post(f"{path}/understand")
        assert response.status_code == 502
        assert (await client.get(path)).json()["analysis_status"] == "failed"
        assert (await client.get(series)).json()["findings"] == []
        assert (await client.post(f"{path}/understand")).status_code == 200
        assert len(stub.requests) == 3


@pytest.mark.asyncio
async def test_concurrent_understanding_requests_claim_once(novel_app, monkeypatch):
    app, _ = novel_app
    stub = use_model(monkeypatch, [interpretation("铜环在暗处发光。")])
    stub.release.clear()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        volume = await client.post(f"{prefix}/series/overlord/volumes", json={"text": "铜环在暗处发光。"})
        chapter = f"{prefix}/chapters/{volume.json()['chapters'][0]['id']}"
        first = asyncio.create_task(client.post(f"{chapter}/understand"))
        await asyncio.wait_for(stub.started.wait(), timeout=3)
        try:
            assert (await client.get(chapter)).json()["analysis_status"] == "running"
            assert (await client.post(f"{chapter}/understand")).status_code == 409
        finally:
            stub.release.set()
            response = await first
        assert response.status_code == 200
        assert len(stub.requests) == 1


@pytest.mark.asyncio
async def test_invalid_block_is_split_and_checked_without_losing_its_second_paragraph(novel_app, monkeypatch):
    app, _ = novel_app
    def scene(number):
        return {
            "summary": "小镇",
            "scenes": [{"title": "街灯", "summary": "街灯", "evidence": [
                {"paragraph_number": number, "sentence_number": 1},
            ]}],
            "findings": [],
        }
    stub = use_model(monkeypatch, [scene(9), scene(9), scene(1), scene(2)])
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        volume = await client.post(f"{prefix}/series/overlord/volumes", json={"text": "灯亮了。\n灯熄了。"})
        chapter_id = volume.json()["chapters"][0]["id"]
        response = await client.post(f"{prefix}/chapters/{chapter_id}/understand")
        assert response.status_code == 200
        found = [s["evidence"][0]["quote"] for s in response.json()["analysis"]["scenes"]]
        assert found == ["灯亮了。", "灯熄了。"]
        assert len(stub.requests) == 4


def test_numbered_evidence_resolves_the_selected_occurrence():
    fragment = novel_understanding.SourceFragment(
        NovelParagraph(id="p", number=4), 10, "「はい。」雨です。「はい。」",
    )
    volume, chapter = NovelVolume(id="v", number=1), NovelChapter(id="c", number=2)
    match, = novel_understanding.evidence_for(
        volume, chapter, [fragment], [SourceQuote(paragraph_number=4, sentence_number=3)],
    )
    assert match["quote"] == "「はい。」"
    assert match["start_offset"] == 10 + fragment.text.rindex(match["quote"])
    for invalid in [
        SourceQuote(paragraph_number=4, sentence_number=4),
        SourceQuote(paragraph_number=4, sentence_number=3, quote="雨です。"),
        SourceQuote(paragraph_number=4),
    ]:
        with pytest.raises(novel_understanding.InvalidEvidenceError):
            novel_understanding.evidence_for(volume, chapter, [fragment], [invalid])


def test_evidence_keeps_whole_paragraph_offsets_across_model_blocks(monkeypatch):
    monkeypatch.setattr(novel_understanding, "BLOCK_CHARS", 10)
    text = "铜环铜环🜂铜环铜环石。铜环在暗处发光。"
    paragraph = NovelParagraph(id="p", chapter_id="c", number=2, text=text)
    volume = NovelVolume(id="v", number=2)
    chapter = NovelChapter(id="c", number=3)
    first, second = novel_understanding.source_blocks([paragraph])
    with pytest.raises(novel_understanding.InvalidEvidenceError):
        novel_understanding.evidence_for(volume, chapter, first, [SourceQuote(paragraph_number=2, quote="铜环")])
    match, = novel_understanding.evidence_for(
        volume, chapter, second, [SourceQuote(paragraph_number=2, quote="在暗处发光")]
    )
    assert text[match["start_offset"]:match["end_offset"]] == "在暗处发光"
    assert novel_source.parse_volume("序章\n\n甲\n\n第十四章 开门\n\n乙")[1].paragraphs == ["乙"]


def test_plain_text_split_retains_indentation_and_markdown_merges_soft_wraps():
    assert novel_source.parse_volume("第一章 开门\n　第一段。\n　第二段。")[0].paragraphs == [
        "　第一段。", "　第二段。",
    ]
    assert novel_source.parse_volume("# 第一章 开门\n\n第一段。\n续行。\n\n第二段。")[0].paragraphs == [
        "第一段。\n续行。", "第二段。",
    ]


@pytest.mark.parametrize("initialized", [False, True])
def test_migration_bootstraps_or_adopts_existing_schema(initialized):
    revision = Path(__file__).parents[1] / "alembic" / "versions" / "20261129_novel_workspace.py"
    migration = run_path(str(revision))
    illustrations = run_path(str(revision.with_name("20261129_novel_illustrations.py")))
    style_references = run_path(str(revision.with_name("20261129_novel_style_refs.py")))
    adopt_findings = run_path(str(revision.with_name("20261129_adopt_novel_findings.py")))
    continuations = run_path(str(revision.with_name("20261201_novel_continuations.py")))
    engine = create_engine("sqlite://")
    if initialized:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            # Legacy create_all databases can predate the cross-panel design flag.
            db.connection().exec_driver_sql("ALTER TABLE novel_findings DROP COLUMN lock_design")
            db.add(Project(id="existing", title="Keep me"))
            db.commit()
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            migration["upgrade"]()
            illustrations["upgrade"]()
            style_references["upgrade"]()
            adopt_findings["upgrade"]()
            continuations["upgrade"]()
        schema = inspect(conn)
        assert "lock_design" in {column["name"] for column in schema.get_columns("novel_findings")}
        assert set(schema.get_table_names()) >= set(Base.metadata.tables)
        assert [index["name"] for index in schema.get_indexes("novel_adaptations")] == [
            "ix_novel_adaptations_project_id"
        ]
    if initialized:
        with Session(engine) as db:
            assert db.get(Project, "existing").title == "Keep me"
    engine.dispose()


@pytest.mark.asyncio
async def test_expired_chapter_run_is_visible_and_retryable(novel_app, monkeypatch):
    app, engine = novel_app
    stub = use_model(monkeypatch, [interpretation("铜环在暗处发光。")])
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        volume = await client.post(f"{prefix}/series/overlord/volumes", json={"text": "铜环在暗处发光。"})
        chapter_id = volume.json()["chapters"][0]["id"]
        with Session(engine) as db:
            chapter = db.get(NovelChapter, chapter_id)
            chapter.analysis_status = "running"
            chapter.analysis_token = "expired-run"
            chapter.analysis_lease_until = datetime(2000, 1, 1)
            db.commit()
        path = f"{prefix}/chapters/{chapter_id}"
        assert (await client.get(path)).json()["analysis_status"] == "failed"
        assert (await client.post(f"{path}/understand")).json()["analysis_status"] == "completed"
        assert len(stub.requests) == 1



@pytest.mark.asyncio
async def test_bulk_dispatch_snapshots_ordered_unfinished_chapters_and_reports_task_status(novel_app, monkeypatch):
    app, engine = novel_app
    sent = []
    api_prefix = "/api/v1/novels"
    series = f"{api_prefix}/series/overlord"

    def send_task(name, **kwargs):
        sent.append((name, kwargs))

    api_states = {}

    def get_result(task_id):
        return api_states.get(task_id, SimpleNamespace(state="PENDING"))

    monkeypatch.setattr(source_routes, "_celery_client", lambda: SimpleNamespace(
        send_task=send_task, AsyncResult=get_result,
    ))
    monkeypatch.setattr(source_routes, "ensure_llm_configured", lambda role: None)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        await client.post(f"{api_prefix}/series", json={"project_id": "overlord"})
        last = (await client.post(f"{series}/volumes", json={"number": 2, "text": "第三章\n丁戊己。"})).json()
        first = (await client.post(
            f"{series}/volumes", json={"number": 1, "text": "第一章\n甲乙。\n第二章\n丙。"},
        )).json()
        ids = [chapter["id"] for chapter in first["chapters"] + last["chapters"]]
        with Session(engine) as db:
            db.get(NovelChapter, ids[0]).analysis_status = "completed"
            db.get(NovelChapter, ids[1]).analysis_status = "failed"
            db.commit()
        queued = await client.post(f"{series}/understand")
        assert queued.status_code == 202
        task_id = queued.json()["task_id"]
        assert queued.json()["chapter_count"] == 2
        assert sent == [(source_routes.BULK_TASK_NAME, {
            "args": ["overlord", ids[1:]], "task_id": task_id, "queue": "understand",
        })]
        status_path = f"{series}/understand/{task_id}"
        assert (await client.get(status_path)).json() == {"status": "queued"}
        api_states[task_id] = SimpleNamespace(
            state="PROGRESS", info={
                "chapter_count": 2, "completed_count": 1, "chapter_id": ids[2], "volume_id": last["id"],
            },
        )
        body = (await client.get(status_path)).json()
        assert (body["status"], body["chapter_id"], body["completed_count"]) == ("running", ids[2], 1)
        api_states[task_id] = SimpleNamespace(state="SUCCESS", info={"chapter_count": 2, "completed_count": 2})
        assert (await client.get(status_path)).json()["status"] == "completed"
        assert (await client.get(f"{series}/understand/not-a-series-task")).status_code == 404

        restricted = await client.post(f"{series}/understand", json={"volume_id": last["id"]})
        assert restricted.json()["chapter_count"] == 1
        assert sent[-1][1]["args"] == ["overlord", [ids[2]]]
        assert (await client.post(f"{series}/understand", json={"volume_id": "unknown"})).status_code == 404


@pytest.mark.asyncio
async def test_bulk_worker_waits_for_active_earlier_volume_and_resumes_in_order(novel_app, monkeypatch):
    app, engine = novel_app

    @asynccontextmanager
    async def worker_db():
        with Session(engine, expire_on_commit=False) as session:
            yield AsyncSessionAdapter(session)

    monkeypatch.setattr(database, "worker_session", worker_db)
    first_text, second_text = "铜环在暗处发光。", "铜环开启暗门。"
    stub = use_model(monkeypatch, [interpretation(first_text), interpretation(second_text, stage="resolved")])
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        series = f"{prefix}/series/overlord"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        volumes = [
            (await client.post(f"{series}/volumes", json={"text": text})).json()
            for text in [first_text, second_text]
        ]
    ids = [volume["chapters"][0]["id"] for volume in volumes]
    with Session(engine) as db:
        prior = db.get(NovelChapter, ids[0])
        prior.analysis_status = "running"
        prior.analysis_lease_until = datetime.now(UTC).replace(tzinfo=None) + timedelta(minutes=2)
        db.commit()
    progress = []
    with pytest.raises(EarlierChapterBusyError, match=ids[0]):
        await understand_in_order("overlord", ids[1:], progress.append)
    assert progress == []
    assert stub.requests == []

    with Session(engine) as db:
        db.get(NovelChapter, ids[0]).analysis_status = "failed"
        db.commit()
    result = await understand_in_order("overlord", ids, progress.append)
    assert result == {"chapter_count": 2, "completed_count": 2}
    assert [state["chapter_id"] for state in progress] == ids
    assert len(stub.requests) == 2
    assert await understand_in_order("overlord", ids, progress.append) == result
    assert len(stub.requests) == 2



def make_png(color):
    output = BytesIO()
    Image.new("RGB", (24, 24), color).save(output, "PNG")
    return output.getvalue()


def illustrated_epub(*, extra_path=None, chapter_document=None, named_cover=False):
    art = make_png("navy")
    cover = make_png("grey")
    data = BytesIO()
    with ZipFile(data, "w") as book:
        book.writestr("mimetype", "application/epub+zip")
        book.writestr("META-INF/container.xml", """
            <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>
        """)
        cover_manifest = (
            '<item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml" properties="cover"/>'
            if named_cover else ""
        )
        cover_ref = '<itemref idref="cover-page" linear="no"/>' if named_cover else ""
        book.writestr("OEBPS/book.opf", f"""
            <package xmlns="http://www.idpf.org/2007/opf">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>原创插图卷</dc:title></metadata>
            <manifest>
              <item id="a" href="text/one.xhtml" media-type="application/xhtml+xml"/>
              <item id="b" href="text/two.xhtml" media-type="application/xhtml+xml"/>
              <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
              <item id="cover" href="art/c.png" media-type="image/png" properties="cover-image"/>
              <item id="picture" href="art/my%20photo.png" media-type="image/png"/>
              {cover_manifest}
            </manifest>
            <spine>{cover_ref}<itemref idref="b"/><itemref idref="nav"/><itemref idref="a"/></spine></package>
        """)
        if named_cover:
            book.writestr("OEBPS/cover.xhtml", """
                <html><body><figure><img src="art/c.png" alt="执杖的安兹"/>
                <figcaption>安兹</figcaption></figure></body></html>
            """)
        book.writestr("OEBPS/text/two.xhtml", chapter_document or """
            <html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">
            <head><title>Document title</title></head><body><h1>第一章 门</h1>
            <p>安兹披着深蓝袍，<em>执杖</em>站在门前。</p>
            <figure><svg xmlns="http://www.w3.org/2000/svg">
               <image xlink:href="../art/my%20photo.png" aria-label="安兹的深蓝袍"/>
            </svg><figcaption>执杖的安兹</figcaption></figure>
            <img src="https://example.invalid/do-not-fetch.png"/>
            <p>奥拉在门后回答。</p></body></html>
        """)
        book.writestr("OEBPS/text/one.xhtml", "<html><body><h1>第二章 庭院</h1><p>他们经过庭院。</p></body></html>")
        book.writestr("OEBPS/art/my photo.png", art)
        book.writestr("OEBPS/art/c.png", cover)
        if extra_path:
            book.writestr(extra_path, "rejected before reading")
    return data.getvalue(), art, cover


def test_epub_spine_and_safety():
    src, art, cover = illustrated_epub()
    title, chapters = novel_epub.parse_epub(src)
    assert title == "原创插图卷"
    assert [chapter.title for chapter in chapters] == ["第一章 门", "第二章 庭院"]
    assert chapters[0].paragraphs == ["安兹披着深蓝袍，执杖站在门前。", "奥拉在门后回答。"]
    cover_node, figure = chapters[0].illustrations
    assert cover_node.role == "cover" and cover_node.raster.data == cover and cover_node.paragraph_number is None
    assert figure.raster.data == art and figure.original_path == "OEBPS/art/my photo.png"
    assert (figure.filename, figure.paragraph_number, figure.alt, figure.caption) == (
        "my photo.png", 1, "安兹的深蓝袍", "执杖的安兹",
    )
    assert novel_epub.safe_href("OEBPS/text/a.xhtml", "../../../outside.png") is None
    assert novel_epub.safe_href("OEBPS/text/a.xhtml", "//localhost/steal.png") is None

    traversing, *_ = illustrated_epub(extra_path="OEBPS/../../outside")
    with pytest.raises(novel_epub.EpubFormatError, match="不安全"):
        novel_epub.parse_epub(traversing)
    entities, *_ = illustrated_epub(chapter_document='<!DOCTYPE html [<!ENTITY boom "bad">]><html>&boom;</html>')
    with pytest.raises(novel_epub.EpubFormatError, match="实体"):
        novel_epub.parse_epub(entities)


@pytest.mark.asyncio
async def test_import_recognizes_single_character_and_keeps_ambiguous_photo_for_review(novel_app, monkeypatch):
    app, engine = novel_app
    raw, original, cover = illustrated_epub()
    store = {}
    monkeypatch.setattr(storage_service, "upload_file", lambda bucket, key, data, mime: store.__setitem__(key, data))
    monkeypatch.setattr(storage_service, "get_object_bytes", lambda bucket, key: store.get(key))
    text = "安兹披着深蓝袍，执杖站在门前。"
    text_model = interpretation(text)
    text_model["findings"].append({
        "kind": "character", "name": "奥拉", "description": "她在门后",
        "evidence": [{"paragraph_number": 2, "quote": "奥拉在门后回答。"}],
    })
    stub = use_model(monkeypatch, [text_model])
    assessments = []

    async def assess(illustration, chapter, volume, nearby, candidates):
        names = {item["name"]: item["asset_id"] for item in candidates}
        assert {"安兹", "奥拉"}.issubset(names)
        assert nearby[0]["text"] == text
        assessments.append(illustration.id)
        single = illustration.paragraph_number == 1
        decorative_cover = illustration.role == "cover"
        return novel_illustrations.VisionAssessment(
            visible_character_count=0 if decorative_cover else 1 if single else 2,
            ambiguous=not (single or decorative_cover),
            suggestions=[
                {"asset_id": names["安兹"], "confidence": 0.96, "reason": "可见蓝袍和手杖"},
                {"asset_id": names["奥拉"], "confidence": 0.30 if single else 0.91, "reason": "位置在门后"},
            ],
        )

    monkeypatch.setattr(novel_illustrations, "assess_image", assess)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        series = f"{prefix}/series/overlord"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        upload = {"file": ("sample.epub", raw, "application/epub+zip")}
        imported = await client.post(f"{series}/volumes", files=upload)
        assert imported.status_code == 201, imported.text
        volume = imported.json()
        assert volume["title"] == "原创插图卷"
        assert (await client.post(f"{series}/volumes", files=upload)).json()["id"] == volume["id"]
        assert set(store.values()) == {original, cover}
        chapter_id = volume["chapters"][0]["id"]
        chapter = f"{prefix}/chapters/{chapter_id}"
        pending = (await client.get(chapter)).json()["illustrations"]
        assert [item["status"] for item in pending] == ["pending", "pending"]
        assert pending[1]["image_url"].startswith("/api/v1/storage/")
        pending_id = pending[1]["id"]
        assert (await client.post(f"{prefix}/illustrations/{pending_id}/understand")).status_code == 409

        understood = await client.post(f"{chapter}/understand")
        assert understood.status_code == 200, understood.text
        figures = understood.json()["illustrations"]
        assert assessments == [figures[0]["id"], pending_id]
        assert figures[0]["role"] == "cover" and figures[0]["asset_id"] is None
        assert figures[1]["status"] == "assigned" and figures[1]["assignment"] == "vision"
        assert figures[1]["suggestions"][0]["name"] == "安兹"
        old_id = figures[1]["asset_image_id"]
        with Session(engine) as db:
            image = db.get(AssetImage, old_id)
            assert image.meta["novel_illustration_id"] == pending_id
            assert image.meta["source_volume_number"] == 1
            assert image.meta["source_chapter_number"] == 1
            assert image.meta["source_paragraph_number"] == 1
            assert image.meta["assignment"] == "vision"
            assert store[image.image_path] == original

        added = await client.post(
            f"{chapter}/illustrations", data={"paragraph_number": 2, "caption": "两人"},
            files={"file": ("group.png", make_png("salmon"), "image/png")},
        )
        assert added.status_code == 201, added.text
        added_id = added.json()["id"]
        second = await client.post(f"{chapter}/understand")
        assert second.status_code == 200, second.text
        group = second.json()["illustrations"][-1]
        assert group["status"] == "unassigned" and group["asset_image_id"] is None
        assert len(group["suggestions"]) == 2
        assert assessments == [figures[0]["id"], pending_id, added_id]
        assert len(stub.requests) == 1

        other_id = group["suggestions"][1]["asset_id"]
        corrected = await client.put(f"{prefix}/illustrations/{pending_id}/assignment", json={"asset_id": other_id})
        assert corrected.status_code == 200, corrected.text
        assert corrected.json()["assignment"] == "manual" and corrected.json()["asset_id"] == other_id
        assert corrected.json()["asset_image_id"] != old_id
        with Session(engine) as db:
            prior = db.get(AssetImage, old_id)
            current = db.get(AssetImage, corrected.json()["asset_image_id"])
            assert prior.kind == "source_archive" and prior.meta["assignment_archived"] is True
            assert current.meta["assignment"] == "manual"
            assert store[current.image_path] == original

        cleared = await client.put(f"{prefix}/illustrations/{pending_id}/assignment", json={"asset_id": None})
        assert cleared.json()["status"] == "unassigned" and cleared.json()["assignment"] == "manual"
        reused = await client.post(f"{prefix}/illustrations/{pending_id}/understand")
        assert reused.json()["asset_id"] is None
        assert assessments == [figures[0]["id"], pending_id, added_id]

        cover_review = await client.post(f"{prefix}/illustrations/{figures[0]['id']}/understand")
        assert cover_review.status_code == 200
        assert cover_review.json()["status"] == "unassigned"
        assert assessments[-1] == figures[0]["id"]
        assert len(stub.requests) == 1


@pytest.mark.parametrize(
    ("alt", "caption", "score", "visible", "ambiguous", "runner_up", "expected"),
    [
        ("沈汀站在河岸", "持杖的沈汀", 0.8, 1, False, 0.1, "hero"),
        ("Portrait of Ainz", None, 0.8, 1, False, 0.1, "hero"),
        ("Portrait of Ainzell", None, 0.8, 1, False, 0.1, None),
        ("沈汀芳在河岸", None, 0.8, 1, False, 0.1, None),
        ("持杖的沈汀", "林槐", 0.8, 1, False, 0.1, None),
        ("持杖的林槐", None, 0.99, 1, False, 0.1, None),
        ("沈汀", None, 0.99, 2, False, 0.1, None),
        ("沈汀", None, 0.99, 1, True, 0.1, None),
        ("沈汀", None, 0.80, 1, False, 0.72, None),
        ("Generic portrait", None, 0.90, 1, False, 0.1, "hero"),
        (None, None, 0.89, 1, False, 0.1, None),
    ],
)
def test_illustration_review_requires_clear_visual_identity_and_exact_names(
    alt, caption, score, visible, ambiguous, runner_up, expected
):
    candidates = [
        {"asset_id": "hero", "name": "沈汀", "aliases": ["Ainz"]},
        {"asset_id": "other", "name": "林槐"},
    ]
    result = novel_illustrations.VisionAssessment(
        visible_character_count=visible,
        ambiguous=ambiguous,
        suggestions=[
            {"asset_id": "hero", "confidence": score, "reason": "可见的衣袍"},
            {"asset_id": "other", "confidence": runner_up, "reason": "另一种解释"},
        ],
    )
    suggestions, adopted = novel_illustrations._review(result, candidates, alt, caption)
    assert len(suggestions) == 2
    assert (adopted["asset_id"] if adopted else None) == expected



@pytest.mark.asyncio
async def test_epub_named_cover_is_reviewed_once_and_can_auto_assign(novel_app, monkeypatch):
    app, engine = novel_app
    upload, _, cover_bytes = illustrated_epub(named_cover=True)
    store = {}
    monkeypatch.setattr(storage_service, "upload_file", lambda bucket, key, data, mime: store.__setitem__(key, data))
    text_stub = use_model(monkeypatch, [interpretation("安兹披着深蓝袍，执杖站在门前。")])
    reviewed = []

    async def assess(illustration, chapter, volume, nearby, candidates):
        reviewed.append(illustration.role)
        asset_id = next(item["asset_id"] for item in candidates if item["name"] == "安兹")
        return novel_illustrations.VisionAssessment(
            visible_character_count=1,
            ambiguous=False,
            suggestions=[{"asset_id": asset_id, "confidence": .8, "reason": "执杖的人物，图注指出其身份"}],
        )

    monkeypatch.setattr(novel_illustrations, "assess_image", assess)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        prefix = "/api/v1/novels"
        await client.post(f"{prefix}/series", json={"project_id": "overlord"})
        imported = await client.post(f"{prefix}/series/overlord/volumes", files={"file": ("sample.epub", upload)})
        assert imported.status_code == 201, imported.text
        cid = imported.json()["chapters"][0]["id"]
        chapter_path = f"{prefix}/chapters/{cid}/understand"
        result = await client.post(chapter_path)
        assert result.status_code == 200, result.text
        cover = next(item for item in result.json()["illustrations"] if item["role"] == "cover")
        assert cover["status"] == "assigned" and cover["assignment"] == "vision"
        assert cover["caption"] == "安兹"
        assert reviewed == ["cover", "illustration"]
        assert (await client.post(chapter_path)).status_code == 200
        assert reviewed == ["cover", "illustration"] and len(text_stub.requests) == 1
        with Session(engine) as db:
            source = db.get(AssetImage, cover["asset_image_id"])
            assert source.meta["source_role"] == "cover"
            assert store[source.image_path] == cover_bytes
