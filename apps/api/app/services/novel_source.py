import hashlib
import re
from datetime import UTC, datetime

from fastapi import HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.novel import NovelChapter, NovelFinding, NovelIllustration, NovelParagraph, NovelSeries, NovelVolume
from app.models.project import Project
from app.schemas.novel import (
    ChapterResponse,
    ChapterSummary,
    EpubImport,
    SeriesCreate,
    SeriesDetail,
    SeriesResponse,
    VolumeImport,
    VolumeResponse,
)
from app.services.novel_epub import EpubFormatError, ParsedChapter, parse_epub
from app.services.novel_illustrations import list_illustrations, store_illustration

MAX_SOURCE_BYTES = 16 * 1024 * 1024
MARKDOWN_HEADING = re.compile(r"^\s{0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$")
CHAPTER_HEADING = re.compile(
    r"^(?:第\s*[\d零〇一二三四五六七八九十百千万兩两壹贰叁肆伍陆柒捌玖拾]+\s*[章节節话話回].*"
    r"|(?:序章|前言|楔子|終章|终章|尾声|尾聲|后记|後記|间章|間章|幕间|幕間)(?:[\s：:·—-].*)?"
    r"|(?:chapter|part)\s+(?:\d+|[IVXLCDM]+)(?:[\s.：:·—–-].*)?"
    r"|(?:prologue|epilogue|interlude|afterword)(?:[\s.：:·—–-].*)?)$",
    re.IGNORECASE,
)


def parse_volume(text: str) -> list[ParsedChapter]:
    """Index paragraph blocks, retaining the exact text used for evidence offsets."""
    chapters: list[ParsedChapter] = []
    title = "第 1 章"
    pending: list[str] = []
    lines = text.split("\n")
    markdown_headings = [MARKDOWN_HEADING.fullmatch(line) for line in lines]
    has_numbered_headings = any(
        CHAPTER_HEADING.fullmatch(heading[1] if heading else line.strip())
        for line, heading in zip(lines, markdown_headings)
    )

    is_markdown = any(markdown_headings)

    def flush() -> None:
        # TXT exports often use a single line break per paragraph. Preserve Markdown soft wraps.
        separator = r"\n[ \t]*\n+|\n(?=　|[ \t]{2})" if is_markdown else r"\n"
        paragraphs = [block.strip("\n") for block in re.split(separator, "\n".join(pending)) if block.strip()]
        if paragraphs:
            chapters.append(ParsedChapter(title, paragraphs))
        pending.clear()

    fence = None
    for line, heading in zip(lines, markdown_headings):
        marker = re.match(r"^\s{0,3}(`{3,}|~{3,})", line)
        if marker:
            if fence is None:
                fence = marker[1]
            elif marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not line[marker.end():].strip():
                fence = None
            pending.append(line)
            continue
        candidate = heading[1] if heading else line.strip()
        if fence is None and (CHAPTER_HEADING.fullmatch(candidate) or (heading and not has_numbered_headings)):
            flush()
            if len(candidate) > 255:
                raise HTTPException(422, "章节标题最多支持 255 个字符")
            title = candidate
        else:
            pending.append(line)
    flush()
    return chapters


async def get_series(db: AsyncSession, series_id: str) -> NovelSeries:
    series = await db.get(NovelSeries, series_id)
    if series is None:
        raise HTTPException(404, "小说系列不存在")
    return series


async def create_series(db: AsyncSession, data: SeriesCreate) -> NovelSeries:
    project = await db.scalar(select(Project).where(Project.id == data.project_id).with_for_update())
    if project is None:
        raise HTTPException(404, "漫画项目不存在")
    series = await db.get(NovelSeries, project.id)
    if series is None:
        series = NovelSeries(id=project.id, title=(data.title or "").strip() or project.title)
        db.add(series)
    await db.commit()
    # MySQL fills the series timestamps on the server; serialize a fully loaded row.
    await db.refresh(series)
    return series


async def series_detail(db: AsyncSession, series_id: str) -> SeriesDetail:
    series = await get_series(db, series_id)
    volumes = (await db.scalars(
        select(NovelVolume).where(NovelVolume.series_id == series.id).order_by(NovelVolume.number)
    )).all()
    chapters = (await db.scalars(
        select(NovelChapter).join(NovelVolume).where(NovelVolume.series_id == series.id).order_by(NovelChapter.number)
    )).all()
    chapters_by_volume: dict[str, list[ChapterSummary]] = {}
    for chapter in chapters:
        chapters_by_volume.setdefault(chapter.volume_id, []).append(summarize_chapter(chapter))
    findings = (await db.scalars(
        select(NovelFinding).where(NovelFinding.series_id == series.id).order_by(NovelFinding.kind, NovelFinding.name)
    )).all()
    return SeriesDetail(
        **SeriesResponse.model_validate(series).model_dump(),
        volumes=[
            VolumeResponse(
                id=volume.id,
                series_id=volume.series_id,
                number=volume.number,
                title=volume.title,
                chapters=chapters_by_volume.get(volume.id, []),
            )
            for volume in volumes
        ],
        findings=findings,
    )


async def import_volume(db: AsyncSession, series_id: str, data: VolumeImport | EpubImport) -> VolumeResponse:
    source_title = None
    if isinstance(data, EpubImport):
        raw = data.data
        try:
            source_title, parsed = await run_in_threadpool(parse_epub, raw)
        except EpubFormatError as exc:
            raise HTTPException(422, str(exc)) from exc
        source_title = source_title or data.filename
    else:
        text = data.text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip("\n")
        try:
            raw = text.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise HTTPException(422, "小说原文须为有效的 UTF-8 文本") from exc
        if len(raw) > MAX_SOURCE_BYTES:
            raise HTTPException(413, "小说卷大小上限为 16 MiB")
        if "\x00" in text:
            raise HTTPException(422, "小说原文包含空字符，请检查 UTF-8 文本")
        parsed = parse_volume(text)
        if not parsed:
            raise HTTPException(422, "小说卷至少需要一个有正文的章节")
    source_hash = hashlib.sha256(raw).hexdigest()

    series = await db.scalar(select(NovelSeries).where(NovelSeries.id == series_id).with_for_update())
    if series is None:
        raise HTTPException(404, "小说系列不存在")
    volume = await db.scalar(select(NovelVolume).where(
        NovelVolume.series_id == series_id, NovelVolume.source_hash == source_hash,
    ))
    if volume is not None:
        chapters = (await db.scalars(
            select(NovelChapter).where(NovelChapter.volume_id == volume.id).order_by(NovelChapter.number)
        )).all()
    else:
        number = data.number
        if number is None:
            number = 1 + (await db.scalar(
                select(func.max(NovelVolume.number)).where(NovelVolume.series_id == series_id)
            ) or 0)
            if number > 2_147_483_647:
                raise HTTPException(409, "卷号已达上限，请指定一个未使用的卷号")
        elif await db.scalar(select(NovelVolume.id).where(
            NovelVolume.series_id == series_id, NovelVolume.number == number,
        )):
            raise HTTPException(409, f"第 {number} 卷已经存在")
        volume = NovelVolume(
            series_id=series_id,
            number=number,
            title=(data.title or "").strip() or source_title or f"第 {number} 卷",
            source_hash=source_hash,
        )
        db.add(volume)
        await db.flush()
        chapters = [
            NovelChapter(volume_id=volume.id, title=chapter.title, number=index)
            for index, chapter in enumerate(parsed, start=1)
        ]
        db.add_all(chapters)
        await db.flush()
        for chapter, content in zip(chapters, parsed):
            db.add_all(
                NovelParagraph(chapter_id=chapter.id, number=index, text=paragraph)
                for index, paragraph in enumerate(content.paragraphs, start=1)
            )
            for position, illustration in enumerate(content.illustrations, start=1):
                await store_illustration(db, series_id, chapter.id, position, illustration)
    await db.commit()
    return VolumeResponse(
        id=volume.id, series_id=series_id, title=volume.title, number=volume.number,
        chapters=[summarize_chapter(chapter) for chapter in chapters],
    )


async def get_chapter(db: AsyncSession, chapter_id: str) -> NovelChapter:
    chapter = await db.get(NovelChapter, chapter_id)
    if chapter is None:
        raise HTTPException(404, "小说章节不存在")
    return chapter


async def import_single_chapter(
    db: AsyncSession, series_id: str, volume_number: int, number: int, title: str,
    volume_title: str | None, body: bytes | None,
) -> ChapterSummary:
    """Save a numbered source entry. A missing body denotes an illustration collection."""
    title = title.strip()
    volume_title = (volume_title or "").strip()
    if not title:
        raise HTTPException(422, "请填写章节标题")
    paragraphs = []
    if body is not None:
        if len(body) > MAX_SOURCE_BYTES:
            raise HTTPException(413, "单章正文大小上限为 16 MiB")
        try:
            text = body.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
        except UnicodeDecodeError as exc:
            raise HTTPException(422, "请使用 UTF-8 编码的 TXT 或 Markdown 文件") from exc
        if "\x00" in text:
            raise HTTPException(422, "章节正文包含空字符，请检查文件编码")
        # A single chapter has explicit boundaries. Headings are ordinary source lines.
        paragraphs = [line for line in text.split("\n") if line.strip()]
        if not paragraphs:
            raise HTTPException(422, "请输入章节正文")

    # Serialize with whole-volume imports as well as concurrent first chapters of a new volume.
    if await db.scalar(select(NovelSeries.id).where(NovelSeries.id == series_id).with_for_update()) is None:
        raise HTTPException(404, "小说系列不存在")
    volume = await db.scalar(select(NovelVolume).where(
        NovelVolume.series_id == series_id, NovelVolume.number == volume_number,
    ))
    if volume is None:
        volume = NovelVolume(
            series_id=series_id, number=volume_number,
            title=volume_title or f"第 {volume_number} 卷",
            source_hash=hashlib.sha256(f"\0manual-volume/{volume_number}".encode()).hexdigest(),
        )
        db.add(volume)
        await db.flush()
    elif volume_title and volume.title != volume_title:
        raise HTTPException(409, f"第 {volume_number} 卷已命名为《{volume.title}》，请确认所属卷")

    chapter = await db.scalar(select(NovelChapter).where(
        NovelChapter.volume_id == volume.id, NovelChapter.number == number,
    ))
    if chapter is not None:
        if chapter.title == title and (chapter.analysis_status == "not_applicable") == (body is None):
            stored = await get_paragraphs(db, chapter.id)
            if paragraphs == [p.text for p in stored]:
                return summarize_chapter(chapter)
        raise HTTPException(409, f"本卷的第 {number} 个位置已有《{chapter.title}》，请选择空闲序号")
    chapter = NovelChapter(
        volume_id=volume.id, number=number, title=title,
        analysis_status="pending" if body is not None else "not_applicable",
    )
    db.add(chapter)
    await db.flush()
    db.add_all([
        NovelParagraph(chapter_id=chapter.id, number=index, text=line)
        for index, line in enumerate(paragraphs, 1)
    ])
    await db.commit()
    return summarize_chapter(chapter)


async def get_paragraphs(db: AsyncSession, chapter_id: str) -> list[NovelParagraph]:
    return list((await db.scalars(
        select(NovelParagraph).where(NovelParagraph.chapter_id == chapter_id).order_by(NovelParagraph.number)
    )).all())


def summarize_chapter(chapter: NovelChapter) -> ChapterSummary:
    summary = ChapterSummary.model_validate(chapter)
    expiry = chapter.analysis_lease_until
    if summary.analysis_status == "running" and expiry is not None and expiry <= datetime.now(UTC).replace(tzinfo=None):
        summary.analysis_status = "failed"
        summary.analysis_error = "上一次章节理解已超时，可以重试"
    return summary


async def chapter_detail(db: AsyncSession, chapter: NovelChapter) -> ChapterResponse:
    paragraphs = await get_paragraphs(db, chapter.id)
    return ChapterResponse(
        **summarize_chapter(chapter).model_dump(),
        analysis=chapter.analysis,
        paragraph_count=len(paragraphs),
        paragraphs=paragraphs,
        illustrations=await list_illustrations(db, chapter.id),
    )


async def pending_chapter_ids(db: AsyncSession, series_id: str, volume_id: str | None) -> list[str]:
    await get_series(db, series_id)
    pending_art = select(NovelIllustration.id).where(
        NovelIllustration.chapter_id == NovelChapter.id,
        NovelIllustration.status.in_(("pending", "failed", "running")),
    ).exists()
    statement = (
        select(NovelChapter.id)
        .join(NovelVolume)
        .where(
            NovelVolume.series_id == series_id,
            NovelChapter.analysis_status != "not_applicable",
            or_(NovelChapter.analysis_status != "completed", pending_art),
        )
        .order_by(NovelVolume.number, NovelChapter.number)
    )
    if volume_id is not None:
        volume = await db.get(NovelVolume, volume_id)
        if volume is None or volume.series_id != series_id:
            raise HTTPException(404, "小说卷不存在")
        statement = statement.where(NovelVolume.id == volume_id)
    return list((await db.scalars(statement)).all())
