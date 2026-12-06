"""Map ordered novel paragraphs to independently editable comic episodes."""

import hashlib
import json
import re
from collections import Counter

from fastapi import HTTPException
from sqlalchemy import func, select

from app.models.asset import Asset
from app.models.episode import Episode
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelIllustration, NovelParagraph, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.schemas.novel_adaptation import VisualProfile
from app.services.novel_asset_details import VISUAL_ASSET_TYPES, character_aliases
from app.services.novel_pacing import SERIAL_TARGET, TEXT_PER_PAGE, serial_episodes


def fingerprint(data) -> str:
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True).encode()
    return hashlib.sha256(raw).hexdigest()


def freeze_source_text(plan, paragraphs):
    text = {(p.chapter_id, p.number): p.text for p in paragraphs}
    for spec in plan["episodes"]:
        passage = [
            text[r["chapter_id"], n] for r in spec["sources"] for n in range(r["start"], r["end"] + 1)
        ]
        spec.update(source_digest=fingerprint(passage), ending_digest=fingerprint(passage[-1]))


async def episode_visual_profile(db, project_id, plan, episode):
    if plan.get("continuation"):
        return episode.get("storyboard_visual_profile", plan["visual_profile"])
    if episode.get("episode_id"):
        # A resumed draft must use the look its first pages were written for.
        return episode.get("storyboard_visual_profile", plan["visual_profile"])
    series = await db.get(NovelSeries, project_id)
    if not series or not series.visual_profile:
        return plan["visual_profile"]
    direction = VisualProfile.from_saved(series.visual_profile).model_dump(
        exclude={"output_language", "image_backend", "max_auto_redraws"},
    )
    return {**plan["visual_profile"], **direction}


async def load_source(db, project_id, chapter_ids, *, require_analysis=True):
    chapters = list(
        (
            await db.scalars(
                select(NovelChapter)
                .join(NovelVolume)
                .where(NovelVolume.series_id == project_id, NovelChapter.id.in_(chapter_ids))
                .order_by(NovelVolume.number, NovelChapter.number)
            )
        ).all()
    )
    if not chapters or len(chapters) != len(chapter_ids):
        raise HTTPException(422, "请选择本作品内的不同章节")
    if any(c.analysis_status == "not_applicable" for c in chapters):
        raise HTTPException(422, "分话需要原文，请选择正文章节")
    if require_analysis and any(c.analysis_status != "completed" for c in chapters):
        raise HTTPException(409, "请先完成所选章节的原文理解")
    blocks = {c.id: [] for c in chapters}
    paragraphs = await db.scalars(
        select(NovelParagraph)
        .where(NovelParagraph.chapter_id.in_(blocks))
        .order_by(NovelParagraph.chapter_id, NovelParagraph.number)
    )
    for p in paragraphs:
        blocks[p.chapter_id].append(p)
    return chapters, [p for chapter in chapters for p in blocks[chapter.id]]


def balanced_groups(paragraphs, count, breaks):
    """Balance reading length, preferring nearby scene and chapter endings."""
    if len(paragraphs) < count:
        raise HTTPException(422, "目标话数超过所选原文段落数")
    cumulative = [0]
    for p in paragraphs:
        cumulative.append(cumulative[-1] + len(p.text))
    cuts = [0]
    target = cumulative[-1] / count
    for n in range(1, count):

        def distance(i):
            p = paragraphs[i - 1]
            penalty = 0 if (p.chapter_id, p.number) in breaks else target * 0.15
            return abs(cumulative[i] - n * target) + penalty

        cuts.append(min(range(cuts[-1] + 1, len(paragraphs) - count + n + 1), key=distance))
    cuts.append(len(paragraphs))
    return [paragraphs[left:right] for left, right in zip(cuts, cuts[1:], strict=False)]


def ranges(paragraphs):
    result = []
    for paragraph in paragraphs:
        if result and result[-1]["chapter_id"] == paragraph.chapter_id and result[-1]["end"] + 1 == paragraph.number:
            result[-1]["end"] = paragraph.number
        else:
            result.append({"chapter_id": paragraph.chapter_id, "start": paragraph.number, "end": paragraph.number})
    return result


async def next_production(db, project_id):
    """Return a concrete episode or an uncovered source interval so repeat clicks address the same work."""
    rows = await db.scalars(select(NovelAdaptation).where(NovelAdaptation.project_id == project_id)
                            .order_by(NovelAdaptation.created_at.desc(), NovelAdaptation.id.desc()))
    plans = [row for row in rows if not row.payload.get("continuation")]
    specs = [s for plan in plans for s in plan.payload["episodes"]]
    reservations = {eid for spec in specs if (eid := spec.get("reserved_id") or spec.get("episode_id"))}
    episodes = dict((await db.execute(select(Episode.id, Episode.status).where(
        Episode.project_id == project_id, Episode.id.in_(reservations)))).all())
    covered = {}
    for s in specs:
        if episodes.get(s.get("episode_id")) == "published":
            for interval in s["sources"]:
                covered.setdefault(interval["chapter_id"], []).append((interval["start"], interval["end"]))

    # Follow the most recent intact plan. Older drafts may be alternate adaptations.
    current = next((p for p in plans if all(
        not (eid := s.get("reserved_id") or s.get("episode_id")) or eid in episodes for s in p.payload["episodes"]
    )), None)
    if current:
        for index, spec in enumerate(current.payload["episodes"]):
            eid = spec.get("episode_id")
            if episodes.get(eid) != "published":
                run = await db.get(GenerationRun, spec["run_id"]) if spec.get("run_id") else None
                return {"plan_id": current.id, "index": index, "episode_id": eid,
                        "active": bool(run and run.status in ("queued", "running")), "title": spec["title"]}

    chapters = await db.execute(select(
        NovelVolume.number, NovelChapter.id, NovelChapter.title, func.max(NovelParagraph.number),
        func.sum(func.char_length(NovelParagraph.text)),
    ).select_from(NovelVolume).join(NovelChapter).join(NovelParagraph).where(
        NovelVolume.series_id == project_id, NovelChapter.analysis_status != "not_applicable",
    ).group_by(NovelVolume.number, NovelChapter.id, NovelChapter.title, NovelChapter.number)
      .order_by(NovelVolume.number, NovelChapter.number))
    ids, first, last, size, volume, title = [], 1, 0, 0, None, ""
    for volume_no, cid, name, total, chars in chapters:
        if ids and (volume_no != volume or size >= SERIAL_TARGET * TEXT_PER_PAGE or len(ids) >= 250):
            break
        start, end = 1, total
        for a, b in sorted(covered.get(cid, [])):
            if a > start:
                end = a - 1
                break
            start = max(start, b + 1)
        if ids and start != 1:
            break
        if start > end:
            continue
        if not ids:
            volume, first, title = volume_no, start, name
        ids.append(cid)
        last = end
        size += chars * (end - start + 1) / total
        if end < total:
            break
    if ids:
        return {"title": title, "source": {"chapter_ids": ids, "first_paragraph": first, "last_paragraph": last}}
    return None


def make_plan(chapters, paragraphs, count, pages, profile, *, target_pages=SERIAL_TARGET, allow_short=False):
    if not paragraphs:
        raise HTTPException(422, "所选区间没有小说正文")
    by_id = {c.id: c for c in chapters}
    scenes = [(c.id, s) for c in chapters for s in (c.analysis or {}).get("scenes", []) if s.get("paragraph_numbers")]
    breaks = {(cid, max(s["paragraph_numbers"])) for cid, s in scenes}
    limits = ranges(paragraphs)
    breaks.update((r["chapter_id"], r["end"]) for r in limits)
    automatic = count is None
    groups = serial_episodes(paragraphs, breaks, target_pages, allow_short=allow_short) if automatic else (
        (group, pages) for group in balanced_groups(paragraphs, count, breaks)
    )
    episodes = []
    for i, (group, page_count) in enumerate(groups, 1):
        positions = {(p.chapter_id, p.number) for p in group}
        selected = [s for cid, s in scenes if all((cid, n) in positions for n in s["paragraph_numbers"])]
        title = selected[0].get("title") if selected else by_id[group[0].chapter_id].title
        synopsis = " ".join(s.get("summary", "") for s in selected) or group[0].text[:180]
        episodes.append(
            {
                "title": (title or f"第 {i} 话")[:255],
                "synopsis": synopsis[:4000],
                "sources": ranges(group),
                "episode_id": None,
                **({"page_count": page_count} if automatic else {}),
            }
        )
    return {
        "chapter_ids": list(by_id),
        "limits": limits,
        "pages_per_episode": target_pages if automatic else pages,
        **({"planning_mode": "auto"} if automatic else {}),
        "episodes": episodes,
        "assets": source_assets(chapters),
        "visual_profile": VisualProfile.from_saved(profile).model_dump(exclude={"max_auto_redraws"}),
    }


def source_assets(chapters):
    assets = {}
    appearances = Counter()
    for c in chapters:
        for f in (c.analysis or {}).get("findings", []):
            aid = f.get("asset_id")
            if aid:
                appearances[aid] += 1
                asset = assets.setdefault(
                    aid,
                    {
                        "id": aid,
                        "name": f["name"],
                        "type": f["kind"],
                        "description": f.get("description", ""),
                        "locked": False,
                    },
                )
                asset.setdefault("appearances", {}).setdefault(c.id, []).extend(f.get("paragraph_numbers", []))
                asset["locked"] |= bool(f.get("lock_design"))
    for aid, asset in assets.items():
        asset["locked"] |= appearances[aid] > 1 and asset["type"] == "character"
    return list(assets.values())


async def populate_assets(db, project_id, payload, paragraphs, *, only_selected=False):
    """Collect references for the selected edition and concrete source paragraphs."""
    positions = {(p.chapter_id, p.number) for p in paragraphs} if only_selected else set()
    selected = {item["id"]: item for item in payload["assets"]}
    illustrated = await db.execute(
        select(NovelIllustration, Asset)
        .join(Asset, NovelIllustration.asset_id == Asset.id)
        .where(
            Asset.project_id == project_id,
            NovelIllustration.chapter_id.in_(payload["chapter_ids"]),
            NovelIllustration.status == "assigned",
            NovelIllustration.asset_image_id.is_not(None),
        )
        .order_by(NovelIllustration.chapter_id, NovelIllustration.position)
    )
    for picture, asset in illustrated:
        if only_selected and (picture.chapter_id, picture.paragraph_number) not in positions:
            continue
        entry = selected.setdefault(
            asset.id,
            {
                "id": asset.id,
                "name": asset.name,
                "type": asset.type,
                "description": asset.description or "",
                "locked": False,
                "appearances": {},
            },
        )
        if picture.paragraph_number:
            occurrences = entry["appearances"].setdefault(picture.chapter_id, [])
            if picture.paragraph_number not in occurrences:
                occurrences.append(picture.paragraph_number)
    if only_selected:
        for entry in list(selected.values()):
            entry["appearances"] = {
                chapter_id: [n for n in numbers if (chapter_id, n) in positions]
                for chapter_id, numbers in entry.get("appearances", {}).items()
            }
            if not any(entry["appearances"].values()):
                del selected[entry["id"]]
    await apply_series_asset_library(db, project_id, selected, paragraphs)
    payload["assets"] = list(selected.values())


def add_named_characters(selected, characters, paragraphs):
    """Find project characters missing from the cached analysis of the selected text."""
    names = {item["name"].casefold() for item in selected.values() if item["type"] == "character"}
    characters = list(characters)
    aliases_by_id = {
        a.id: {a.name.strip(), *character_aliases(a.tags)}
        for a in characters
    }
    frequency = Counter(key for nameset in aliases_by_id.values() for key in {n.casefold() for n in nameset})
    for character in characters:
        name = character.name.strip()
        if character.id in selected or not name or name.casefold() in names:
            continue
        terms = []
        for term in aliases_by_id[character.id]:
            if term != name and (frequency[term.casefold()] != 1 or "的" in term or "（" in term):
                continue
            escaped = re.escape(term)
            if re.search(r"[a-zA-Z]", term) and not re.search(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]", term):
                escaped = rf"(?<!\w){escaped}(?!\w)"
            terms.append(escaped)
        pattern = re.compile("|".join(terms), re.IGNORECASE)
        appearances: dict[str, list[int]] = {}
        for paragraph in paragraphs:
            if pattern.search(paragraph.text):
                appearances.setdefault(paragraph.chapter_id, []).append(paragraph.number)
        if appearances:
            selected[character.id] = {
                "id": character.id,
                "name": name,
                "type": "character",
                "description": character.description or "",
                "locked": False,
                "appearances": appearances,
            }
            names.add(name.casefold())


def apply_project_assets(selected, assets, paragraphs):
    """Use library designs while retaining the source findings and their evidence."""
    source_numbers = {}
    for paragraph in paragraphs:
        source_numbers.setdefault(paragraph.chapter_id, set()).add(paragraph.number)
    for asset in assets:
        tags = asset.tags if isinstance(asset.tags, dict) else {}
        curated = tags.get("novel_source_appearances")
        appearances = {}
        if isinstance(curated, dict):
            for chapter_id, numbers in curated.items():
                if isinstance(numbers, list) and chapter_id in source_numbers:
                    valid = sorted({n for n in numbers if type(n) is int and n in source_numbers[chapter_id]})
                    if valid:
                        appearances[chapter_id] = valid
        if asset.id not in selected and not appearances:
            continue
        entry = selected.setdefault(
            asset.id, {"id": asset.id, "description": "", "locked": False, "appearances": {}}
        )
        entry.update(name=asset.name, type=asset.type)
        if asset.type == "character" and (aliases := character_aliases(tags)):
            entry["aliases"] = aliases
        if asset.description is not None:
            entry["description"] = asset.description
        if isinstance(direction := tags.get("novel_art_direction"), str):
            entry.update(description=direction, design_override=direction)
        if isinstance(visual_tags := tags.get("visual_tags"), list):
            clean_tags = list(dict.fromkeys(tag.strip() for tag in visual_tags if isinstance(tag, str) and tag.strip()))
            if clean_tags:
                entry["visual_tags"] = clean_tags
        entry["locked"] |= tags.get("novel_lock_design") is True
        for chapter_id, numbers in appearances.items():
            existing = entry["appearances"].get(chapter_id, [])
            entry["appearances"][chapter_id] = sorted(set(existing).union(numbers))


async def apply_series_asset_library(db, project_id, selected, paragraphs):
    records = (await db.scalars(
        select(Asset).where(Asset.project_id == project_id, Asset.type.in_(VISUAL_ASSET_TYPES))
        .order_by(Asset.created_at, Asset.id)
    )).all()
    add_named_characters(selected, (asset for asset in records if asset.type == "character"), paragraphs)
    apply_project_assets(selected, records, paragraphs)


def plan_key(payload):
    # Execution receipts and episode reservations are independent of the source cut.
    return fingerprint(
        {
            "chapters": payload["chapter_ids"],
            "pages": payload["pages_per_episode"],
            "episodes": [
                {key: ep[key] for key in ("title", "synopsis", "sources", "page_count") if key in ep}
                for ep in payload["episodes"]
            ],
            "assets": payload["assets"],
            "profile": payload["visual_profile"],
            **({"continuation": payload["continuation"]} if payload.get("continuation") else {}),
        }
    )


def validate_edit(plan, edit):
    limits = plan["limits"]
    # Walk intervals without expanding untrusted start/end numbers into large lists.
    current = 0
    next_number = limits[0]["start"]
    for ep in edit.episodes:
        for src in ep.sources:
            if (
                current == len(limits)
                or src.chapter_id != limits[current]["chapter_id"]
                or src.start != next_number
                or src.end > limits[current]["end"]
            ):
                raise HTTPException(422, "来源区间应按原文顺序连续覆盖所选章节")
            next_number = src.end + 1
            if src.end == limits[current]["end"]:
                current += 1
                if current < len(limits):
                    next_number = limits[current]["start"]
    if current != len(limits):
        raise HTTPException(422, "分话未覆盖全部所选原文")
    assets = {a["id"]: a for a in plan["assets"]}
    if set(assets) != {a.id for a in edit.assets} or len(assets) != len(edit.assets):
        raise HTTPException(422, "方案资产不匹配")
    updated = []
    for a in edit.assets:
        old = assets[a.id]
        if "manga_asset_id" in a.model_fields_set and (not plan.get("continuation") or old["type"] != "character"):
            raise HTTPException(422, "只有续画方案中的小说角色可以对应漫画角色")
        item = {**old, **a.model_dump(exclude={"manga_asset_id"})}
        if a.description != old["description"]:
            item["design_override"] = a.description
        updated.append(item)
    return {**plan, "episodes": [{**e.model_dump(), "episode_id": None} for e in edit.episodes], "assets": updated}
