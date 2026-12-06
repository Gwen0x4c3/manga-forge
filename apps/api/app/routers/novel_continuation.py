"""Plan a novel-backed continuation inside the selected manga project."""

from statistics import median
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.dependencies import get_db
from app.models.branch import Branch
from app.models.episode import Episode
from app.models.episode_page import EpisodePage
from app.models.novel import NovelChapter, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation, NovelContinuationBinding, NovelContinuationEpisode
from app.models.project import Project
from app.routers.novel_adaptation import generate, series_row
from app.schemas.novel_adaptation import SourceRange
from app.services.continuation_art import episode_continuation_art, freeze_continuation_art
from app.services.continuation_match import match_continuation
from app.services.novel_adaptation import (
    fingerprint,
    freeze_source_text,
    load_source,
    make_plan,
    plan_key,
    populate_assets,
)
from app.services.novel_pacing import SERIAL_MAX, SERIAL_MIN, SERIAL_TARGET

router = APIRouter(prefix="/episodes/{episode_id}/continuation")


class MatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    series_id: str = Field(min_length=1, max_length=36)


class ContinuationPlanRequest(MatchRequest):
    chapter_id: str = Field(min_length=1, max_length=36)
    start: int = Field(ge=1)
    end_chapter_id: str = Field(min_length=1, max_length=36)
    first_action: str = Field(default="", max_length=1200)
    matched_evidence: str = Field(default="", max_length=2400)
    base_page_number: int | None = Field(default=None, ge=1)
    skip_ranges: list[SourceRange] = Field(default_factory=list, max_length=100)
    follow_manga_style: bool = True
    pages_per_episode: int | None = Field(default=None, ge=1, le=50)
    episode_count: int | None = Field(default=None, ge=1, le=100)

    @model_validator(mode="after")
    def manual_page_targets(self):
        if (self.episode_count is None) != (self.pages_per_episode is None):
            raise ValueError("请同时指定漫画话数与每话页数，或使用自动分话")
        return self


async def origin(db, episode_id, *, lock=False):
    episode = await db.get(Episode, episode_id, with_for_update=lock)
    if not episode:
        raise HTTPException(404, "漫画话不存在")
    if episode.source.startswith("import_"):
        return episode, episode, None
    if not episode.continuation_plan_id:
        raise HTTPException(422, "请从导入的漫画原稿或已完成的原著续画进入")
    if episode.status != "published":
        raise HTTPException(409, "请先完成本话排版，再从成稿继续")
    try:
        art = await episode_continuation_art(db, episode)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    link = art.context
    base = await db.get(Episode, link["base_episode_id"])
    if not base or base.project_id != episode.project_id:
        raise HTTPException(409, "原始漫画交接话已删除")
    previous = {**art.spec["sources"][-1], "ending_digest": art.spec.get("ending_digest")}
    return episode, base, previous


@router.get("")
async def continuation_options(episode_id: str, db: AsyncSession = Depends(get_db)):
    episode, base, previous = await origin(db, episode_id)
    binding = await db.get(NovelContinuationBinding, base.branch_id)
    source = episode.source_series_id or (binding.series_id if binding else None)
    query = select(NovelSeries.id, NovelSeries.title).order_by(NovelSeries.title, NovelSeries.id)
    rows = (await db.execute(query)).all()
    return {"series": [{"id": sid, "title": title} for sid, title in rows], "base_episode_id": base.id,
            "source_series_id": source, "previous_end": previous}


@router.get("/sources")
async def episode_sources(episode_id: str, db: AsyncSession = Depends(get_db)):
    episode = await db.get(Episode, episode_id)
    if not episode or not episode.continuation_plan_id:
        raise HTTPException(404, "本话没有原著续画方案")
    try:
        art = await episode_continuation_art(db, episode)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return art.sources


@router.post("/match")
async def suggest_start(episode_id: str, request: MatchRequest, db: AsyncSession = Depends(get_db)):
    episode, base, previous = await origin(db, episode_id)
    await series_row(db, request.series_id)
    result = await match_continuation(db, base, request.series_id,
                                      previous if episode.source_series_id == request.series_id else None)
    for candidate in result["candidates"]:
        if anchor := candidate.get("last_matched"):
            path = await db.scalar(select(EpisodePage.image_path).where(
                EpisodePage.episode_id == base.id, EpisodePage.page_index == anchor["page"] - 1,
            ).limit(1))
            if path:
                candidate["evidence_page"] = {"number": anchor["page"], "image_path": path}
    if episode.id == base.id and result["status"] == "recommended":
        last = result["candidates"][0].get("last_matched")
        if last and await published_overlap(db, base, request.series_id, last):
            result["note"] = "本话漫画结尾对应的小说段落，也出现在较早的 AI 续画成稿里。可从本话另开分支。"
    return result


async def published_overlap(db, base, series_id, last):
    origin_episode = aliased(Episode)
    query = (
        select(Episode.id, NovelAdaptation.payload)
        .join(NovelContinuationEpisode, NovelContinuationEpisode.episode_id == Episode.id)
        .join(NovelAdaptation, NovelAdaptation.id == NovelContinuationEpisode.plan_id)
        .join(origin_episode, origin_episode.id == NovelAdaptation.payload["base_episode_id"].as_string())
        .where(
            Episode.project_id == base.project_id, Episode.status == "published",
            NovelContinuationEpisode.series_id == series_id, origin_episode.branch_id == base.branch_id,
            origin_episode.number < base.number,
        )
    )
    for eid, payload in await db.execute(query):
        for spec in payload["episodes"]:
            if spec.get("episode_id") == eid and any(
                r["chapter_id"] == last["chapter_id"] and r["start"] <= last["paragraph"] <= r["end"]
                for r in spec["sources"]
            ):
                return True
    return False


async def selected_text(db, request, *, require_analysis=True):
    ordered = list(await db.scalars(
        select(NovelChapter.id).join(NovelVolume).where(
            NovelVolume.series_id == request.series_id, NovelChapter.analysis_status != "not_applicable",
        ).order_by(NovelVolume.number, NovelChapter.number)
    ))
    if request.chapter_id not in ordered or request.end_chapter_id not in ordered:
        raise HTTPException(422, "起止章节必须是所选原著中的正文")
    chapter_ids = ordered[ordered.index(request.chapter_id):ordered.index(request.end_chapter_id) + 1]
    if not 1 <= len(chapter_ids) <= 250:
        raise HTTPException(422, "截止章应位于起始章之后或与其相同，一次最多选择 250 章")
    chapters, paragraphs = await load_source(db, request.series_id, chapter_ids, require_analysis=require_analysis)
    numbers = {(p.chapter_id, p.number) for p in paragraphs}
    if (request.chapter_id, request.start) not in numbers:
        raise HTTPException(422, "起始段落不在所选原文内")
    excluded = {}
    for interval in request.skip_ranges:
        if (interval.chapter_id, interval.start) not in numbers or (interval.chapter_id, interval.end) not in numbers:
            raise HTTPException(422, "跳过区间超出所选原文")
        if interval.chapter_id == request.chapter_id and interval.start < request.start:
            raise HTTPException(422, "跳过区间早于本次续画的起始段")
        excluded.setdefault(interval.chapter_id, []).append((interval.start, interval.end))
    selected = [p for p in paragraphs
                if (p.chapter_id != request.chapter_id or p.number >= request.start)
                and not any(a <= p.number <= b for a, b in excluded.get(p.chapter_id, []))]
    if not selected:
        raise HTTPException(422, "所选原著区间没有可画的段落")
    return chapters, selected


async def usual_page_count(db, base):
    count = func.count(EpisodePage.id)
    pages = list(await db.scalars(
        select(count).select_from(Episode).join(EpisodePage)
        .where(Episode.branch_id == base.branch_id, Episode.number <= base.number,
               Episode.source.startswith("import_"), Episode.category == "regular")
        .group_by(Episode.id, Episode.number).having(count.between(SERIAL_MIN, SERIAL_MAX))
        .order_by(Episode.number.desc()).limit(5)
    ))
    return round(median(pages)) if len(pages) >= 3 else SERIAL_TARGET


@router.post("/plans", status_code=201)
async def create_continuation_plan(
    episode_id: str, request: ContinuationPlanRequest, db: AsyncSession = Depends(get_db),
):
    return await _create_plan(db, episode_id, request, automatic=False)


@router.post("/produce", status_code=202)
async def produce_continuation(
    episode_id: str, request: ContinuationPlanRequest, db: AsyncSession = Depends(get_db),
):
    plan = await _create_plan(db, episode_id, request, automatic=True)
    parent = await db.get(Episode, episode_id)
    return await generate(parent.project_id, plan["id"], 0, True, db, automatic=True)


async def _create_plan(db, episode_id, request, *, automatic):
    series = await db.get(NovelSeries, request.series_id, with_for_update=True)
    if not series:
        raise HTTPException(404, "原著小说不存在")
    parent, base, _ = await origin(db, episode_id, lock=True)
    owner = parent.project_id
    await db.scalar(select(Project.id).where(Project.id == owner).with_for_update())
    chapters, paragraphs = await selected_text(db, request, require_analysis=not automatic)
    if request.base_page_number and not await db.scalar(select(EpisodePage.id).where(
        EpisodePage.episode_id == base.id, EpisodePage.page_index == request.base_page_number - 1,
    ).limit(1)):
        raise HTTPException(422, "漫画依据页不在所选原稿内")
    target_pages = await usual_page_count(db, base) if request.episode_count is None else request.pages_per_episode
    plan = make_plan(chapters, paragraphs, request.episode_count, request.pages_per_episode,
                     series.visual_profile, target_pages=target_pages, allow_short=automatic)
    freeze_source_text(plan, paragraphs)
    await populate_assets(db, series.id, plan, paragraphs, only_selected=True)
    # Append to the same AI series only when starting at its tip in the same edition.
    append = parent.continuation_plan_id and parent.source_series_id == series.id and parent.number == await db.scalar(
        select(func.max(Episode.number)).where(Episode.branch_id == parent.branch_id)
    )
    branch = await db.get(Branch, parent.branch_id) if append else Branch(
        id=str(uuid4()), project_id=owner, base_branch_id=parent.branch_id, base_episode_id=parent.id,
        name=f"原著续画 · {parent.label or parent.number} · {series.title}"[:100], is_default=False,
    )
    link = {
        "series_id": series.id, "series_title": series.title, "branch_id": branch.id, "base_episode_id": base.id,
        "parent_episode_id": parent.id, "first_action": request.first_action, "evidence": request.matched_evidence,
        "base_page_number": request.base_page_number, "skip_ranges": [r.model_dump() for r in request.skip_ranges],
    }
    plan.update(continuation=link, source_series_id=series.id, base_episode_id=base.id)
    try:
        plan = await freeze_continuation_art(db, owner, plan)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    plan["visual_profile"]["follow_manga_style"] = request.follow_manga_style and bool(
        plan["continuation"]["page_references"]
    )
    # A fresh branch ID is an output. Only confirmed source and art inputs identify a repeated request.
    plan_input = {**plan, "continuation": {k: v for k, v in plan["continuation"].items() if k != "branch_id"}}
    if automatic:
        plan["prepare_source"] = True
        request_key = fingerprint(["produce", parent.id, request.model_dump(),
                                   [(p.chapter_id, p.number, p.text) for p in paragraphs]])
    else:
        request_key = fingerprint([parent.id, request.model_dump(), plan_input])
    previous = await db.scalar(select(NovelAdaptation).where(
        NovelAdaptation.project_id == owner, NovelAdaptation.payload["continuation_key"].as_string() == request_key,
    ).order_by(NovelAdaptation.created_at.desc(), NovelAdaptation.id.desc()).limit(1))
    if previous and await db.get(Branch, previous.payload["continuation"]["branch_id"]):
        reserved = {item["reserved_id"] for item in previous.payload["episodes"] if item.get("reserved_id")}
        if not reserved or reserved == set(await db.scalars(select(Episode.id).where(Episode.id.in_(reserved)))):
            return {"id": previous.id, **previous.payload}
    if not append:
        db.add(branch)
    binding = await db.get(NovelContinuationBinding, base.branch_id)
    if binding is None:
        db.add(NovelContinuationBinding(branch_id=base.branch_id, series_id=series.id))
    else:
        binding.series_id = series.id
    plan["continuation_key"] = request_key
    plan["plan_key"] = plan_key(plan)
    record = NovelAdaptation(id=str(uuid4()), project_id=owner, payload=plan)
    db.add(record)
    await db.commit()
    return {"id": record.id, **plan}
