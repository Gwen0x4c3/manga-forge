import json
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4

from celery import Celery
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request
from fastapi import Path as ApiPath
from fastapi import UploadFile as FastAPIUploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import UploadFile

from app.config import settings
from app.core.llm import ensure_llm_configured
from app.dependencies import get_db
from app.models.novel import NovelSeries
from app.schemas.novel import (
    BulkUnderstandingQueued,
    BulkUnderstandingRequest,
    BulkUnderstandingStatus,
    ChapterResponse,
    ChapterSummary,
    EpubImport,
    IllustrationAssignment,
    IllustrationResponse,
    SeriesCreate,
    SeriesDetail,
    SeriesResponse,
    VolumeImport,
    VolumeResponse,
)
from app.services import novel_illustrations, novel_source, novel_understanding
from app.services.novel_epub import MAX_EPUB_BYTES, MAX_IMAGE_BYTES

router = APIRouter()
BULK_TASK_NAME = "workers.tasks.novel_source.understand_series"


def _task_prefix(series_id: str) -> str:
    return f"novel-understand:{series_id}:"


def _celery_client() -> Celery:
    return Celery("mangaforge-api", broker=settings.CELERY_BROKER_URL, backend=settings.CELERY_RESULT_BACKEND)



@router.get("/series", response_model=list[SeriesResponse])
async def list_series(db: AsyncSession = Depends(get_db)):
    return (await db.scalars(select(NovelSeries).order_by(NovelSeries.created_at.desc(), NovelSeries.id))).all()


@router.post("/series", response_model=SeriesResponse, status_code=201)
async def create_series(data: SeriesCreate, db: AsyncSession = Depends(get_db)):
    return await novel_source.create_series(db, data)


@router.get("/series/{series_id}", response_model=SeriesDetail)
async def get_series(series_id: str, db: AsyncSession = Depends(get_db)):
    return await novel_source.series_detail(db, series_id)


async def import_request(request: Request) -> VolumeImport | EpubImport:
    media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    try:
        if media_type == "application/json":
            return VolumeImport.model_validate(await request.json())
        if media_type not in {"multipart/form-data", "application/x-www-form-urlencoded"}:
            raise HTTPException(415, "请提交 JSON 文本或 TXT、MD、EPUB 文件")
        async with request.form(max_files=1, max_fields=3, max_part_size=novel_source.MAX_SOURCE_BYTES) as form:
            upload, text = form.get("file"), form.get("text")
            title, number = form.get("title") or None, form.get("number") or None
            if upload is not None:
                if text:
                    raise HTTPException(422, "请在上传文件和粘贴原文中选择一种")
                if not isinstance(upload, UploadFile) or not upload.filename:
                    raise HTTPException(422, "请选择 TXT、MD 或 EPUB 文件")
                extension = Path(upload.filename).suffix.lower()
                if extension not in {".txt", ".md", ".epub"}:
                    raise HTTPException(422, "请选择 TXT、MD 或 EPUB 文件")
                limit = MAX_EPUB_BYTES if extension == ".epub" else novel_source.MAX_SOURCE_BYTES
                raw = await upload.read(limit + 1)
                if len(raw) > limit:
                    raise HTTPException(413, f"小说卷大小上限为 {limit // (1024 * 1024)} MiB")
                if extension == ".epub":
                    return EpubImport.model_validate({
                        "title": title, "number": number, "data": raw, "filename": Path(upload.filename).stem[:255],
                    })
                text = raw.decode("utf-8-sig")
                title = title or Path(upload.filename).stem
            return VolumeImport.model_validate({"title": title, "number": number, "text": text})
    except UnicodeDecodeError as exc:
        raise HTTPException(422, "小说原文须为有效的 UTF-8 文本") from exc
    except (ValidationError, json.JSONDecodeError) as exc:
        raise HTTPException(422, "请填写有效的卷名、卷号和原文") from exc


@router.post(
    "/series/{series_id}/volumes",
    response_model=VolumeResponse,
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": VolumeImport.model_json_schema()},
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "title": {"type": "string"},
                            "number": {"type": "integer", "minimum": 1},
                            "text": {"type": "string"},
                            "file": {"type": "string", "format": "binary"},
                        },
                    },
                },
            },
        },
    },
)
async def import_volume(series_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    return await novel_source.import_volume(db, series_id, await import_request(request))


@router.put("/series/{series_id}/volumes/{volume_number}/chapters/{number}", response_model=ChapterSummary)
async def import_single_chapter(
    series_id: str,
    volume_number: Annotated[int, ApiPath(ge=1, le=2_147_483_647)],
    number: Annotated[int, ApiPath(ge=1, le=2_147_483_647)],
    title: str = Form(..., min_length=1, max_length=255),
    volume_title: str | None = Form(None, max_length=255),
    kind: Literal["text", "illustrations"] = Form("text"),
    file: FastAPIUploadFile | None = File(None),
    db: AsyncSession = Depends(get_db),
):
    if kind == "text" and (not file or Path(file.filename or "").suffix.lower() not in {".txt", ".md"}):
        raise HTTPException(422, "请选择单章 TXT 或 Markdown 文件，或粘贴正文")
    if kind == "illustrations" and file is not None:
        raise HTTPException(422, "请先建立插图集，再添加插图文件")
    body = await file.read(novel_source.MAX_SOURCE_BYTES + 1) if file is not None else None
    return await novel_source.import_single_chapter(db, series_id, volume_number, number, title, volume_title, body)


@router.get("/chapters/{chapter_id}", response_model=ChapterResponse)
async def get_chapter(chapter_id: str, db: AsyncSession = Depends(get_db)):
    chapter = await novel_source.get_chapter(db, chapter_id)
    return await novel_source.chapter_detail(db, chapter)


@router.post("/chapters/{chapter_id}/understand", response_model=ChapterResponse)
async def understand_chapter(chapter_id: str, db: AsyncSession = Depends(get_db)):
    chapter = await novel_understanding.understand_chapter(db, chapter_id)
    return await novel_source.chapter_detail(db, chapter)



@router.post("/series/{series_id}/understand", response_model=BulkUnderstandingQueued, status_code=202)
async def queue_bulk_understanding(
    series_id: str,
    data: BulkUnderstandingRequest | None = None,
    db: AsyncSession = Depends(get_db),
):
    chapters = await novel_source.pending_chapter_ids(db, series_id, data.volume_id if data else None)
    if chapters:
        ensure_llm_configured("main_llm")
    task_id = f"{_task_prefix(series_id)}{uuid4()}"
    try:
        await run_in_threadpool(
            _celery_client().send_task, BULK_TASK_NAME, args=[series_id, chapters], task_id=task_id, queue="understand",
        )
    except Exception as exc:
        raise HTTPException(503, "批量理解任务提交失败，请检查任务队列后重试") from exc
    return BulkUnderstandingQueued(task_id=task_id, chapter_count=len(chapters))


@router.get(
    "/series/{series_id}/understand/{task_id}",
    response_model=BulkUnderstandingStatus,
    response_model_exclude_none=True,
)
async def bulk_understanding_status(series_id: str, task_id: str, db: AsyncSession = Depends(get_db)):
    await novel_source.get_series(db, series_id)
    prefix = _task_prefix(series_id)
    try:
        suffix = task_id.removeprefix(prefix)
        if suffix == task_id or str(UUID(suffix)) != suffix:
            raise ValueError
    except ValueError as exc:
        raise HTTPException(404, "批量理解任务不存在") from exc

    def read_task_state() -> BulkUnderstandingStatus:
        result = _celery_client().AsyncResult(task_id)
        state = result.state
        if state in {"FAILURE", "REVOKED"}:
            return BulkUnderstandingStatus(status="failed", error="批量理解未完成，请检查章节状态后重试")
        if state == "RETRY":
            return BulkUnderstandingStatus(status="retrying")
        if state in {"PROGRESS", "SUCCESS"}:
            info = result.info or {}
            return BulkUnderstandingStatus(
                status="completed" if state == "SUCCESS" else "running",
                chapter_count=info.get("chapter_count"),
                completed_count=info.get("completed_count"),
                chapter_id=info.get("chapter_id"),
                volume_id=info.get("volume_id"),
            )
        return BulkUnderstandingStatus(status="running" if state == "STARTED" else "queued")

    try:
        return await run_in_threadpool(read_task_state)
    except Exception as exc:
        raise HTTPException(503, "无法读取批量理解任务状态，请稍后重试") from exc



@router.post("/chapters/{chapter_id}/illustrations", response_model=IllustrationResponse, status_code=201)
async def upload_illustration(
    chapter_id: str,
    file: FastAPIUploadFile = File(...),
    paragraph_number: int | None = Form(default=None, ge=1),
    alt: str | None = Form(default=None, max_length=4000),
    caption: str | None = Form(default=None, max_length=4000),
    db: AsyncSession = Depends(get_db),
):
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "单张插图须小于 20 MiB")
    row = await novel_illustrations.add_illustration(
        db, chapter_id, data, file.filename or "", paragraph_number, alt, caption,
    )
    if row.status == "pending" and (await novel_source.get_chapter(db, chapter_id)).analysis_status == "completed":
        row = await novel_illustrations.recognize_one(db, row.id)
    return novel_illustrations.illustration_response(row)


@router.put("/illustrations/{illustration_id}/assignment", response_model=IllustrationResponse)
async def assign_illustration(illustration_id: str, data: IllustrationAssignment, db: AsyncSession = Depends(get_db)):
    row = await novel_illustrations.manually_assign(db, illustration_id, data.asset_id)
    return novel_illustrations.illustration_response(row)


@router.post("/illustrations/{illustration_id}/understand", response_model=IllustrationResponse)
async def understand_illustration(illustration_id: str, db: AsyncSession = Depends(get_db)):
    row = await novel_illustrations.recognize_one(db, illustration_id, explicit=True)
    return novel_illustrations.illustration_response(row)
