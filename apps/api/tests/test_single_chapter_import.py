import httpx
import pytest
from app.services import novel_source, storage_service
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter, make_png
from test_novel_source import novel_app as novel_app

SERIES = "/api/v1/novels/series"
CHAPTERS = "/api/v1/novels/chapters"


@pytest.mark.asyncio
async def test_append_chapter_preserves_headings_evidence_and_retries(novel_app):
    app, _ = novel_app
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        await client.post(SERIES, json={"project_id": "overlord"})
        volumes = f"{SERIES}/overlord/volumes"
        book = (await client.post(volumes, json={"text": "第一話 啟程\n原文。"})).json()
        first = f"{CHAPTERS}/{book['chapters'][0]['id']}"
        original = (await client.get(first)).json()
        url = f"{volumes}/1/chapters/2"
        lines = ["　街灯亮了。", "## 小標題", "第二章", "這行仍然是正文。"]
        files = {"file": ("連載.md", ("\ufeff" + "\r\n".join(lines)).encode("utf-8"))}
        data = {"title": "第二話 雨夜"}
        result = await client.put(url, data=data, files=files)
        assert result.status_code == 200, result.text
        chapter = result.json()
        assert chapter["volume_id"] == book["id"]
        assert chapter["analysis_status"] == "pending"
        assert chapter["title"] == data["title"]
        retry = await client.put(url, data=data, files=files)
        assert retry.json()["id"] == chapter["id"]
        conflict = await client.put(url, data=data, files={"file": ("不同.txt", "改动。".encode())})
        assert conflict.status_code == 409
        saved = (await client.get(f"{CHAPTERS}/{chapter['id']}")).json()
        assert [p["text"] for p in saved["paragraphs"]] == lines
        assert (await client.get(first)).json() == original
        assert len((await client.get(f"{SERIES}/overlord")).json()["volumes"][0]["chapters"]) == 2


@pytest.mark.asyncio
async def test_first_import_can_be_an_album_or_a_text_chapter(novel_app, monkeypatch):
    app, engine = novel_app
    monkeypatch.setattr(storage_service, "upload_file", lambda *args: None)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        await client.post(SERIES, json={"project_id": "overlord"})
        url = f"{SERIES}/overlord/volumes/1/chapters"
        album = (await client.put(f"{url}/1", data={
            "kind": "illustrations", "volume_title": "春", "title": "卷首插图",
        })).json()
        assert album["analysis_status"] == "not_applicable"
        details = f"{CHAPTERS}/{album['id']}"
        assert (await client.post(f"{details}/understand")).status_code == 422
        added = await client.post(f"{details}/illustrations", files={"file": ("cover.png", make_png("navy"))})
        assert added.status_code == 201
        assert len((await client.get(details)).json()["illustrations"]) == 1

        new = await client.put(f"{url}/2", data={"title": "序章"}, files={"file": ("story.txt", b"First page")})
        assert new.status_code == 200
        with Session(engine) as db:
            pending = await novel_source.pending_chapter_ids(AsyncSessionAdapter(db), "overlord", None)
            assert pending == [new.json()["id"]]
        new_volume = f"{SERIES}/overlord/volumes/2/chapters/1"
        for filename, body in (("empty.txt", b" \r\n"), ("invalid.md", b"\xff"), ("book.epub", b"not text")):
            rejected = await client.put(new_volume, data={"title": "一"}, files={"file": (filename, body)})
            assert rejected.status_code == 422
        monkeypatch.setattr(novel_source, "MAX_SOURCE_BYTES", 8)
        oversized = await client.put(new_volume, data={"title": "一"}, files={"file": ("a.txt", b"x" * 9)})
        assert oversized.status_code == 413
        before = (await client.get(f"{SERIES}/overlord")).json()["volumes"]
        assert len(before) == 1 and before[0]["title"] == "春"
        accepted = await client.put(new_volume, data={"title": "一"}, files={"file": ("a.txt", b"new")})
        assert accepted.status_code == 200
