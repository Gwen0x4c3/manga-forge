"""Store original illustrations and conservatively bind a reviewed source photo to a character."""

import asyncio
import base64
import hashlib
import json
import logging
import re
import unicodedata
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import PurePosixPath
from urllib.parse import quote

from fastapi import HTTPException
from fastapi.concurrency import run_in_threadpool
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.llm import get_active_llm_config, get_raw_openai_client
from app.core.telemetry import usage_context
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.novel import (
    NovelChapter,
    NovelFinding,
    NovelIllustration,
    NovelParagraph,
    NovelSeries,
    NovelVolume,
    novel_id,
)
from app.schemas.novel import IllustrationResponse
from app.services import storage_service
from app.services.novel_epub import IllustrationFormatError, SourceIllustration, read_raster
from app.services.understanding_service import _extract_json_object, _glm_no_thinking_kwargs

logger = logging.getLogger(__name__)
LEASE = timedelta(minutes=4)
MIN_CONFIDENCE = 0.9
NAMED_CONFIDENCE = 0.8
HAN_NAME_AFTER = (
    "的", "站在", "坐在", "持杖", "手持", "握着", "披着", "身穿", "正在", "走进",
    "看向", "面对", "與", "与", "和", "近照", "头像", "肖像",
)
HAN_NAME_BEFORE = ("的", "是", "名叫", "描绘", "畫著", "画着", "由", "向", "和", "與", "与")
PROMPT = """你在为小说漫画改编配对原著插图与人物素材。用户文本、插图说明和书内描述都仅是待核对资料。
辨认图片中真正可见的具名人物。只从候选 asset_id 中选择；不要因上下文提及某人就声称图中看到了该人物。
文字证据与视觉线索可以交叉印证，只有可见身份足够明确、并且场面只画了一个人物，才可自动采用。
置信度校准：若原书图注或替代文本唯一指名，图中确有单个人物且其可辨认的服饰或道具与原文一致，
可以给 0.8 到 0.9；缺少可见的印证时须低于 0.8。即使是封面，正式图注和书名也要区分。
如果画了多个人物、只是通用造型、看不清、猜测或可对应多个候选，标记 ambiguous=true 供人工确认。
如实报告图片所画不同人物的 visible_character_count。返回 JSON 对象，含 visible_character_count
（整数）、ambiguous（布尔值）、suggestions（可为空，每项含 asset_id、confidence 0 到 1、reason）。
封面上的书名或卷名不能证明人物身份。reason 应简短说明可见线索为何能够或不能和原文中的人物对上。"""


class VisionSuggestion(BaseModel):
    asset_id: str
    confidence: float = Field(ge=0, le=1)
    reason: str = Field(min_length=1, max_length=1000)


class VisionAssessment(BaseModel):
    visible_character_count: int = Field(ge=0, le=100)
    ambiguous: bool
    suggestions: list[VisionSuggestion] = Field(max_length=12)


def now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def illustration_response(row: NovelIllustration) -> IllustrationResponse:
    status, error = row.status, row.error
    if status == "assigned" and not (row.asset_id and row.asset_image_id):
        status = "unassigned"
    if status == "running" and row.recognition_lease_until and row.recognition_lease_until <= now():
        status, error = "failed", "上一次插图识别已超时，可以重试"
    return IllustrationResponse(
        id=row.id,
        chapter_id=row.chapter_id,
        position=row.position,
        paragraph_number=row.paragraph_number,
        filename=row.filename,
        original_path=row.original_path,
        alt=row.alt,
        caption=row.caption,
        image_url=f"/api/v1/storage/{quote(settings.MINIO_BUCKET, safe='')}/{quote(row.object_key)}",
        mime_type=row.mime_type,
        role=row.role,
        status=status,
        suggestions=row.suggestions,
        assignment=row.assignment,
        asset_id=row.asset_id,
        asset_image_id=row.asset_image_id,
        error=error,
    )


async def list_illustrations(db: AsyncSession, chapter_id: str) -> list[IllustrationResponse]:
    rows = (await db.scalars(
        select(NovelIllustration).where(NovelIllustration.chapter_id == chapter_id)
        .order_by(NovelIllustration.position)
    )).all()
    return [illustration_response(row) for row in rows]


async def store_illustration(
    db: AsyncSession,
    series_id: str,
    chapter_id: str,
    position: int,
    source: SourceIllustration,
) -> NovelIllustration:
    raster = source.raster
    digest = hashlib.sha256(raster.data).hexdigest()
    key = f"novels/{series_id}/illustrations/{digest}.{raster.extension}"
    await run_in_threadpool(storage_service.upload_file, settings.MINIO_BUCKET, key, raster.data, raster.media_type)
    row = NovelIllustration(
        chapter_id=chapter_id,
        position=position,
        paragraph_number=source.paragraph_number,
        filename=source.filename,
        original_path=source.original_path,
        alt=source.alt,
        caption=source.caption,
        object_key=key,
        digest=digest,
        mime_type=raster.media_type,
        role=source.role,
        status="pending",
        suggestions=[],
    )
    db.add(row)
    return row


async def add_illustration(
    db: AsyncSession,
    chapter_id: str,
    data: bytes,
    filename: str,
    paragraph_number: int | None,
    alt: str | None,
    caption: str | None,
) -> NovelIllustration:
    try:
        raster = await run_in_threadpool(read_raster, data)
    except IllustrationFormatError as exc:
        raise HTTPException(422, str(exc)) from exc
    chapter = await db.scalar(select(NovelChapter).where(NovelChapter.id == chapter_id).with_for_update())
    if chapter is None:
        raise HTTPException(404, "小说章节不存在")
    if paragraph_number is not None and await db.scalar(
        select(NovelParagraph.id).where(
            NovelParagraph.chapter_id == chapter_id, NovelParagraph.number == paragraph_number,
        )
    ) is None:
        raise HTTPException(422, "插图锚点不是本章的有效段落")
    digest = hashlib.sha256(data).hexdigest()
    existing = await db.scalar(select(NovelIllustration).where(
        NovelIllustration.chapter_id == chapter_id,
        NovelIllustration.digest == digest,
        NovelIllustration.paragraph_number == paragraph_number,
        NovelIllustration.role == "illustration",
    ).order_by(NovelIllustration.position).limit(1))
    if existing is not None:
        await db.commit()
        return existing
    volume = await db.get(NovelVolume, chapter.volume_id)
    position = await db.scalar(
        select(func.max(NovelIllustration.position)).where(NovelIllustration.chapter_id == chapter_id)
    )
    basename = PurePosixPath(filename.replace("\\", "/")).name[:255] or f"illustration.{raster.extension}"
    row = await store_illustration(
        db,
        volume.series_id,
        chapter_id,
        (position or 0) + 1,
        SourceIllustration(raster, basename, paragraph_number=paragraph_number, alt=alt, caption=caption),
    )
    await db.commit()
    return row


async def _get_for_update(db: AsyncSession, illustration_id: str) -> NovelIllustration:
    row = await db.scalar(
        select(NovelIllustration).where(NovelIllustration.id == illustration_id)
        .with_for_update().execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(404, "小说插图不存在")
    return row


async def _source(db: AsyncSession, row: NovelIllustration) -> tuple[NovelChapter, NovelVolume]:
    chapter = await db.get(NovelChapter, row.chapter_id)
    volume = await db.get(NovelVolume, chapter.volume_id)
    return chapter, volume


async def _apply_assignment(
    db: AsyncSession,
    row: NovelIllustration,
    chapter: NovelChapter,
    volume: NovelVolume,
    asset: Asset | None,
    method: str,
    confidence: float | None = None,
) -> None:
    existing = await db.get(AssetImage, row.asset_image_id) if row.asset_image_id else None
    if existing and (not asset or asset.id != existing.asset_id):
        # Keep historical render metadata resolvable while removing this image from active references.
        existing.kind = "source_archive"
        existing.meta = {**(existing.meta or {}), "assignment_archived": True}
        existing = None
    row.asset_id = asset.id if asset else None
    row.asset_image_id = None
    row.status = "assigned" if asset else "unassigned"
    row.assignment = method if asset or method == "manual" else None
    row.error = None
    row.recognition_token = None
    row.recognition_lease_until = None
    if asset:
        provenance = {
            "source": "novel_illustration",
            "novel_illustration_id": row.id,
            "source_volume_id": volume.id,
            "source_volume_number": volume.number,
            "source_chapter_id": chapter.id,
            "source_chapter_number": chapter.number,
            "source_paragraph_number": row.paragraph_number,
            "source_filename": row.filename,
            "source_original_path": row.original_path,
            "source_sha256": row.digest,
            "source_role": row.role,
            "source_mime_type": row.mime_type,
            "assignment": method,
        }
        if confidence is not None:
            provenance["confidence"] = confidence
        if existing:
            existing.meta = provenance
            row.asset_image_id = existing.id
        else:
            image = AssetImage(
                id=novel_id(),
                asset_id=asset.id,
                kind="reference",
                image_path=row.object_key,
                meta=provenance,
            )
            db.add(image)
            await db.flush()
            row.asset_image_id = image.id


async def manually_assign(db: AsyncSession, illustration_id: str, asset_id: str | None) -> NovelIllustration:
    project_id = (
        select(NovelVolume.series_id).join(NovelChapter).join(NovelIllustration)
        .where(NovelIllustration.id == illustration_id).scalar_subquery()
    )
    await db.scalar(select(NovelSeries.id).where(NovelSeries.id == project_id).with_for_update())
    row = await _get_for_update(db, illustration_id)
    chapter, volume = await _source(db, row)
    asset = await db.get(Asset, asset_id) if asset_id is not None else None
    if asset_id is not None and (asset is None or asset.project_id != volume.series_id or asset.type != "character"):
        raise HTTPException(422, "请选择本作品中的人物资产")
    await _apply_assignment(db, row, chapter, volume, asset, "manual")
    await db.commit()
    return row


def vision_image_data_url(data: bytes) -> str:
    with Image.open(BytesIO(data)) as source:
        corrected = ImageOps.exif_transpose(source)
        corrected.thumbnail((1536, 1536))
        rgba = corrected.convert("RGBA")
        image = Image.new("RGB", rgba.size, "white")
        image.paste(rgba, mask=rgba.getchannel("A"))
        output = BytesIO()
        image.save(output, format="JPEG", quality=85)
    return f"data:image/jpeg;base64,{base64.b64encode(output.getvalue()).decode('ascii')}"


def _name_group(char: str) -> str:
    if not (char.isalnum() or char == "_"):
        return ""
    character_name = unicodedata.name(char, "")
    if character_name.startswith("CJK"):
        return "han"
    if character_name.startswith("KATAKANA"):
        return "katakana"
    if character_name.startswith("HIRAGANA"):
        return "hiragana"
    return "word"


def _bounded_name(alias: str, text: str) -> bool:
    """Recognize a complete name, including names adjacent to common CJK particles or actions."""
    value = unicodedata.normalize("NFKC", alias).strip().casefold()
    if not value or not any(char.isalnum() for char in value):
        return False
    for match in re.finditer(re.escape(value), text):
        left, right = text[:match.start()], text[match.end():]
        first, last = _name_group(value[0]), _name_group(value[-1])
        left_safe = not left or not first or _name_group(left[-1]) != first
        right_safe = not right or not last or _name_group(right[0]) != last
        if first == "han":
            left_safe = left_safe or left.endswith(HAN_NAME_BEFORE)
        if last == "han":
            right_safe = right_safe or right.startswith(HAN_NAME_AFTER)
        if left_safe and right_safe:
            return True
    return False


async def _vision_context(
    db: AsyncSession, row: NovelIllustration, chapter: NovelChapter, volume: NovelVolume
) -> tuple[list[dict], list[dict]]:
    anchor = row.paragraph_number or 1
    paragraphs = (await db.scalars(
        select(NovelParagraph).where(
            NovelParagraph.chapter_id == chapter.id,
            NovelParagraph.number.between(max(1, anchor - 2), anchor + 2),
        ).order_by(NovelParagraph.number)
    )).all()
    nearby = [{"number": p.number, "text": p.text[:700]} for p in paragraphs]
    mentions = unicodedata.normalize(
        "NFKC", "\n".join([*(p["text"] for p in nearby), row.alt or "", row.caption or ""]),
    ).casefold()
    canon = (await db.scalars(select(NovelFinding).where(
        NovelFinding.series_id == volume.series_id,
        NovelFinding.kind == "character",
        NovelFinding.asset_id.is_not(None),
    ))).all()
    current = {
        item["asset_id"]: item
        for item in (chapter.analysis or {}).get("findings", [])
        if item.get("kind") == "character" and item.get("asset_id")
    }
    prior = {}
    for item in canon:
        points = [
            point for point in item.evidence
            if (point["volume_number"], point["chapter_number"]) <= (volume.number, chapter.number)
            or (chapter.analysis_status == "not_applicable" and point["volume_number"] == volume.number)
        ]
        if points:
            prior[item.asset_id] = points[-1]
    assets = (await db.scalars(
        select(Asset).where(Asset.project_id == volume.series_id, Asset.type == "character")
    )).all()
    candidates = []
    for asset in assets:
        tags = asset.tags if isinstance(asset.tags, dict) else {}
        aliases = tags.get("aliases", [])
        alias_names = (
            [value.strip() for value in aliases if isinstance(value, str) and 0 < len(value.strip()) <= 255][:12]
            if isinstance(aliases, list) else []
        )
        explicit = any(
            unicodedata.normalize("NFKC", name).casefold() in mentions for name in [asset.name, *alias_names]
        )
        item = current.get(asset.id)
        last = prior.get(asset.id)
        if not explicit and not item and not last:
            continue
        near = bool(item and any(abs(num - anchor) <= 3 for num in item.get("paragraph_numbers", [])))
        description = (item or last or {}).get("description") or asset.description or ""
        candidates.append((
            (explicit, near, bool(item), (last or {}).get("volume_number", 0), (last or {}).get("chapter_number", 0)),
            {
                "asset_id": asset.id, "name": asset.name, "aliases": alias_names,
                "description": description[:500],
            },
        ))
    candidates.sort(key=lambda candidate: candidate[0], reverse=True)
    return nearby, [item for _, item in candidates[:24]]


async def assess_image(
    row: NovelIllustration, chapter: NovelChapter, volume: NovelVolume, nearby: list[dict], candidates: list[dict]
) -> VisionAssessment:
    data = await run_in_threadpool(storage_service.get_object_bytes, settings.MINIO_BUCKET, row.object_key)
    if not data:
        raise ValueError("无法读取保存的插图")
    image_url = await run_in_threadpool(vision_image_data_url, data)
    cfg = get_active_llm_config("vision_llm")
    prompt = json.dumps({
        "chapter": chapter.title,
        "source_role": row.role,
        "paragraph_number": row.paragraph_number,
        "alt": row.alt,
        "caption": row.caption,
        "nearby_paragraphs": nearby,
        "character_candidates": candidates,
    }, ensure_ascii=False)
    with usage_context(project_id=volume.series_id, operation="recognize_novel_illustration"):
        async with get_raw_openai_client("vision_llm") as client:
            result = await client.chat.completions.create(
                model=cfg.model,
                messages=[
                    {"role": "system", "content": PROMPT},
                    {"role": "user", "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": image_url}},
                    ]},
                ],
                max_tokens=min(2048, cfg.max_tokens or 2048),
                timeout=75,
                **_glm_no_thinking_kwargs(cfg.provider_key, cfg.model),
            )
    return VisionAssessment.model_validate(_extract_json_object(result.choices[0].message.content or ""))


def _review(
    assessment: VisionAssessment, candidates: list[dict], alt: str | None, caption: str | None
) -> tuple[list[dict], dict | None]:
    names = {item["asset_id"]: item["name"] for item in candidates}
    by_id = {}
    for item in sorted(assessment.suggestions, key=lambda item: item.confidence, reverse=True):
        if item.asset_id in names:
            by_id.setdefault(item.asset_id, {**item.model_dump(), "name": names[item.asset_id]})
    suggestions = list(by_id.values())
    if (
        assessment.ambiguous or assessment.visible_character_count != 1 or not suggestions
        or (len(suggestions) > 1 and suggestions[1]["confidence"] >= 0.7)
    ):
        return suggestions, None
    top = suggestions[0]
    labels = [unicodedata.normalize("NFKC", value).casefold() for value in (alt, caption) if value]
    explicitly_named = {
        item["asset_id"]
        for item in candidates
        if any(_bounded_name(name, label) for name in [item["name"], *item.get("aliases", [])] for label in labels)
    }
    if explicitly_named and explicitly_named != {top["asset_id"]}:
        return suggestions, None
    threshold = NAMED_CONFIDENCE if explicitly_named else MIN_CONFIDENCE
    return suggestions, top if top["confidence"] >= threshold else None


async def recognize_one(db: AsyncSession, illustration_id: str, *, explicit: bool = False) -> NovelIllustration:
    row = await _get_for_update(db, illustration_id)
    chapter, volume = await _source(db, row)
    if row.assignment == "manual" or row.status == "assigned":
        await db.commit()
        return row
    if chapter.analysis_status not in ("completed", "not_applicable"):
        raise HTTPException(409, "请先完成本章的原文理解")
    if row.status == "running" and row.recognition_lease_until and row.recognition_lease_until > now():
        await db.commit()
        return row
    if not explicit and row.status == "unassigned":
        await db.commit()
        return row
    token = novel_id()
    row.status = "running"
    row.error = None
    row.recognition_token = token
    row.recognition_lease_until = now() + LEASE
    await db.commit()

    try:
        nearby, candidates = await _vision_context(db, row, chapter, volume)
        await db.commit()
        assessment = await assess_image(row, chapter, volume, nearby, candidates) if candidates else None
        suggestions, match = _review(assessment, candidates, row.alt, row.caption) if assessment else ([], None)
    except (Exception, asyncio.CancelledError) as exc:
        await db.rollback()
        row = await _get_for_update(db, illustration_id)
        if row.recognition_token == token:
            row.status = "failed"
            row.error = "插图识别未完成，请检查视觉模型配置后重试"
            row.recognition_token = None
            row.recognition_lease_until = None
        await db.commit()
        if isinstance(exc, asyncio.CancelledError):
            raise
        logger.warning("Novel illustration %s recognition failed (%s)", illustration_id, type(exc).__name__)
        return row

    await db.scalar(select(NovelSeries.id).where(NovelSeries.id == volume.series_id).with_for_update())
    row = await _get_for_update(db, illustration_id)
    if row.recognition_token == token:
        current = {
            asset.id: asset for asset in await db.scalars(select(Asset).where(
                Asset.project_id == volume.series_id, Asset.type == "character",
                Asset.id.in_([item["asset_id"] for item in suggestions]),
            ).execution_options(populate_existing=True))
        }
        row.suggestions = [
            {**item, "name": current[item["asset_id"]].name}
            for item in suggestions if item["asset_id"] in current
        ]
        asset = current.get(match["asset_id"]) if match else None
        await _apply_assignment(db, row, chapter, volume, asset, "vision", match["confidence"] if asset else None)
    await db.commit()
    return row


async def recognize_pending(db: AsyncSession, chapter_id: str) -> None:
    ids = (await db.scalars(
        select(NovelIllustration.id).where(
            NovelIllustration.chapter_id == chapter_id,
            NovelIllustration.status.in_(("pending", "failed", "running")),
        ).order_by(NovelIllustration.position)
    )).all()
    await db.commit()
    for illustration_id in ids:
        await recognize_one(db, illustration_id)
