"""Capture continuation references from the selected edition and source cut."""

from collections import defaultdict
from dataclasses import dataclass
from mimetypes import guess_type

from sqlalchemy import select

from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.episode_page import EpisodePage
from app.models.novel import NovelChapter, NovelIllustration, NovelStyleReference, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.models.project import Project
from app.services.novel_asset_details import character_aliases
from app.services.novel_understanding import canonical_name


def in_source_cut(ref, sources):
    return any(
        src["chapter_id"] == ref["chapter_id"] and src["start"] <= ref["start"] <= ref["end"] <= src["end"]
        for src in sources
    )


async def source_chapter_order(db, series_id, cited):
    rows = await db.execute(
        select(NovelChapter.id, NovelVolume.number, NovelChapter.number)
        .join(NovelVolume)
        .where(NovelVolume.series_id == series_id, NovelChapter.id.in_(cited))
    )
    return {cid: (volume, number) for cid, volume, number in rows}


def image_snapshot(image):
    return {"id": image.id, "image_path": image.image_path, "kind": image.kind, "meta": image.meta or {}}


def first_planned_episode(plan, spec):
    first = plan["episodes"][0]
    return spec is first or bool(spec.get("episode_id") and spec["episode_id"] == first.get("episode_id"))


def storyboard_ending(storyboard):
    """Keep the final visible state and spoken lines of the version used for layout."""
    pages = storyboard.get("pages") or []
    if not pages or not pages[-1].get("panels"):
        return {}
    final_page = pages[-1]
    fields = ("scene", "location", "characters", "items", "dialogue")
    return {
        "reading_direction": storyboard.get("reading_direction", "rtl"),
        "panels": [
            {field: panel[field] for field in fields if field in panel} for panel in final_page["panels"][-3:]
        ],
    }


async def published_handoff(db, episode):
    receipt = await db.scalar(select(EpisodeMemory).where(
        EpisodeMemory.episode_id == episode.id, EpisodeMemory.type == "layout_result",
    ).order_by(EpisodeMemory.created_at.desc(), EpisodeMemory.id.desc()).limit(1))
    if not receipt:
        return {}, None
    ending = receipt.content.get("handoff")
    if ending is None:
        # Earlier layout records did not retain the storyboard state. Use the board if it predates the layout.
        board = await db.scalar(select(EpisodeMemory.content).where(
            EpisodeMemory.episode_id == episode.id, EpisodeMemory.type == "storyboard_json",
            EpisodeMemory.created_at <= receipt.created_at,
        ).order_by(EpisodeMemory.created_at.desc(), EpisodeMemory.id.desc()).limit(1))
        ending = storyboard_ending(board) if board else {}
    pages = receipt.content.get("pages") or []
    if not pages or not (path := pages[-1].get("image_path")):
        return ending, None
    return ending, {
        "id": receipt.id, "episode_id": episode.id, "image_path": path, "source": "continuation",
        "label": f"已采用续画 第 {pages[-1].get('page_number') or len(pages)} 页",
        "mime_type": guess_type(path)[0] or "image/png", "ending": True,
    }


GENERIC_CHARACTER_NAMES = frozenset({
    "父亲", "爸爸", "母亲", "妈妈", "叔叔", "阿姨", "伯父", "舅舅", "婶婶", "姑姑", "爷爷", "奶奶",
    "外公", "外婆", "哥哥", "姐姐", "弟弟", "妹妹", "老师", "医生", "父", "母", "兄", "姉", "弟", "妹",
    "お父さん", "お母さん", "おじさん", "おばさん", "お兄ちゃん", "お姉ちゃん", "先生",
    "father", "dad", "mother", "mom", "mum", "uncle", "aunt", "brother", "sister", "grandpa", "grandma",
    "doctor", "teacher", "boy", "girl", "man", "woman",
})


def _identity_names(asset):
    names = {canonical_name(name) for name in [asset.name, *character_aliases(asset.tags or {})]}
    return {name for name in names if len(name) > 1 and name not in GENERIC_CHARACTER_NAMES}


def _automatic_mappings(novel_assets, manga_assets, manga_images):
    manga_by_name = defaultdict(set)
    for asset in manga_assets.values():
        for name in _identity_names(asset):
            manga_by_name[name].add(asset.id)
    matches = {}
    reverse = defaultdict(set)
    for asset in novel_assets.values():
        if asset.type != "character":
            continue
        matches[asset.id] = {manga_id for name in _identity_names(asset) for manga_id in manga_by_name[name]}
        for manga_id in matches[asset.id]:
            reverse[manga_id].add(asset.id)
    return {
        novel_id: manga_id
        for novel_id, candidates in matches.items() if len(candidates) == 1
        for manga_id in candidates if len(reverse[manga_id]) == 1 and manga_id in manga_images
    }


async def _official_cut(db, project_id, continuation):
    base = await db.get(Episode, continuation["base_episode_id"])
    if not base or base.project_id != project_id or not base.source.startswith("import_"):
        raise ValueError("所选漫画交接话不属于当前漫画版本")
    episodes = await db.scalars(
        select(Episode).where(
            Episode.project_id == project_id, Episode.branch_id == base.branch_id,
            Episode.number <= base.number, Episode.source.like("import_%"),
        )
    )
    return base, {ep.id: ep for ep in episodes if ep.source.startswith("import_")}


async def _manga_portraits(db, project_id, base, history, cutoff_page):
    assets = {
        asset.id: asset for asset in await db.scalars(
            select(Asset).where(Asset.project_id == project_id, Asset.type == "character")
            .order_by(Asset.name, Asset.id)
        ) if set(asset.episode_ids or {}).intersection(history)
    }
    images = await db.scalars(
        select(AssetImage).where(
            AssetImage.asset_id.in_(assets), AssetImage.kind.in_(("reference", "turnaround", "thumbnail")),
        )
    )
    eligible = defaultdict(list)
    for image in images:
        meta = image.meta or {}
        episode_id = meta.get("source_episode_id") or meta.get("episode_id")
        if episode_id not in history:
            continue
        if episode_id == base.id and cutoff_page is not None:
            index = meta.get("page_index")
            page_number = index + 1 if type(index) is int else meta.get("page_number")
            if type(page_number) is not int or not 1 <= page_number <= cutoff_page:
                continue
        if image.image_path and (meta.get("manual_primary") or meta.get("cropped_manually") or meta.get("grounded")):
            eligible[image.asset_id].append(image)
    for matches in eligible.values():
        matches.sort(key=lambda image: (
            bool(image.meta.get("manual_primary")),
            bool(image.meta.get("cropped_manually")),
            bool(image.meta.get("auto_elected")),
            history[image.meta.get("source_episode_id") or image.meta.get("episode_id")].number,
            image.meta.get("portrait_score") or 0,
            image.id,
        ), reverse=True)
    return assets, eligible


async def continuation_character_options(db, project_id, continuation):
    base, history = await _official_cut(db, project_id, continuation)
    assets, eligible = await _manga_portraits(db, project_id, base, history, continuation.get("base_page_number"))
    options = []
    for asset_id, images in eligible.items():
        image = images[0]
        episode_id = image.meta.get("source_episode_id") or image.meta.get("episode_id")
        episode = history[episode_id]
        options.append({
            "id": asset_id, "name": assets[asset_id].name, "image_path": image.image_path,
            "episode_label": episode.label or str(episode.number),
        })
    return sorted(options, key=lambda item: (item["name"], item["id"]))


def _set_manga_mapping(entry, snapshots, mapping, assets, portraits):
    entry.pop("manga_asset_id", None)
    entry.pop("manga_asset_name", None)
    if mapping:
        entry.update(manga_asset_id=mapping, manga_asset_name=assets[mapping].name)
    snapshots["manga"] = [image_snapshot(image) for image in portraits.get(mapping, [])]


async def remap_continuation_characters(db, project_id, plan, changes):
    continuation = plan["continuation"]
    base, history = await _official_cut(db, project_id, continuation)
    assets, portraits = await _manga_portraits(db, project_id, base, history, continuation.get("base_page_number"))
    mapped = set()
    references = dict(continuation.get("asset_references") or {})
    for entry in plan["assets"]:
        novel_id = entry["id"]
        mapping = changes.get(novel_id, entry.get("manga_asset_id"))
        if mapping:
            if mapping in mapped:
                raise ValueError("同一漫画角色已对应其他小说角色，请先取消原有对应")
            mapped.add(mapping)
        if novel_id not in changes:
            continue
        if mapping and mapping not in portraits:
            raise ValueError("所选漫画角色在此版本的交接点之前没有可用参考图")
        snapshot = dict(references.get(novel_id) or {})
        _set_manga_mapping(entry, snapshot, mapping, assets, portraits)
        references[novel_id] = snapshot
    return {**plan, "continuation": {**continuation, "asset_references": references}}


async def freeze_continuation_art(db, project_id, plan):
    continuation = plan["continuation"]
    series_id = continuation["series_id"]
    base, history = await _official_cut(db, project_id, continuation)
    cutoff_page = continuation.get("base_page_number")
    page_query = select(EpisodePage).where(EpisodePage.episode_id == base.id)
    if cutoff_page is not None:
        page_query = page_query.where(EpisodePage.page_index < cutoff_page)
    pages = (await db.scalars(page_query.order_by(EpisodePage.page_index.desc(), EpisodePage.id))).all()
    # Sample earlier artwork for technique. The last page is evidence for locating the source cut.
    earlier = pages[1:] or pages
    mid = len(earlier) // 2
    selected_pages = list(dict.fromkeys(earlier[:1] + earlier[mid:mid + 1]))
    parent_id = continuation.get("parent_episode_id", base.id)
    parent = await db.get(Episode, parent_id) if parent_id != base.id else None
    adopted_ending, adopted_page = {}, None
    if parent_id != base.id:
        if (
            not parent or parent.project_id != project_id
            or not parent.continuation_plan_id or parent.status != "published"
        ):
            raise ValueError("所选续画交接话未采用或不属于当前漫画")
        adopted_ending, adopted_page = await published_handoff(db, parent)
    rules = await db.scalar(select(Project.canon_rules).where(Project.id == project_id))
    direction = adopted_ending.get("reading_direction") or (rules or {}).get("reading_direction")
    page_refs = [
        {"id": page.id, "episode_id": base.id, "image_path": page.image_path,
         "label": f"官方原稿 第 {page.page_index + 1} 页",
         "mime_type": guess_type(page.image_path)[0] or "image/png",
         "official": True, "ending": False}
        for page in selected_pages
    ]
    if adopted_page:
        page_refs.append(adopted_page)
    sources = [src for spec in plan["episodes"] for src in spec.get("limits", spec["sources"])]
    cited = {src["chapter_id"] for src in sources}
    chapters = await source_chapter_order(db, series_id, cited)
    if set(chapters) != cited:
        raise ValueError("续画区间含有不属于所绑定原著的章节")
    uploads = await db.scalars(select(NovelStyleReference).where(NovelStyleReference.series_id == series_id))
    source_styles = [
        {"id": ref.id, "image_path": ref.object_key, "label": ref.filename,
         "mime_type": ref.mime_type, "source": "upload"}
        for ref in uploads
    ]
    illustrations = await db.scalars(
        select(NovelIllustration).where(NovelIllustration.chapter_id.in_(cited)).order_by(NovelIllustration.position)
    )
    source_styles.extend(
        {"id": ref.id, "image_path": ref.object_key, "label": ref.filename, "mime_type": ref.mime_type,
         "source": "book", "chapter_id": ref.chapter_id, "paragraph_number": ref.paragraph_number}
        for ref in illustrations
        if ref.paragraph_number is not None and in_source_cut(
            {"chapter_id": ref.chapter_id, "start": ref.paragraph_number, "end": ref.paragraph_number}, sources,
        )
    )

    entries = plan["assets"]
    novel_ids = {asset["id"] for asset in entries}
    novel_assets = {
        asset.id: asset for asset in await db.scalars(
            select(Asset).where(Asset.project_id == series_id, Asset.id.in_(novel_ids))
        )
    }
    if set(novel_assets) != novel_ids:
        raise ValueError("续画方案含有不属于所绑定原著的资产")
    manga_assets, manga_images = await _manga_portraits(db, project_id, base, history, cutoff_page)
    images = await db.scalars(
        select(AssetImage).where(
            AssetImage.asset_id.in_(novel_ids), AssetImage.kind.in_(("reference", "turnaround")),
        ).order_by(AssetImage.created_at, AssetImage.id)
    )
    novel_images = defaultdict(list)
    for image in images:
        meta = image.meta or {}
        if meta.get("source") == "novel_illustration":
            chapter_id = meta.get("source_chapter_id")
            number = meta.get("source_paragraph_number")
            if number is None or not in_source_cut(
                {"chapter_id": chapter_id, "start": number, "end": number}, sources,
            ):
                continue
        novel_images[image.asset_id].append(image)

    automatic = _automatic_mappings(novel_assets, manga_assets, manga_images)
    snapshots = {}
    assets = []
    for asset in entries:
        novel_asset = novel_assets[asset["id"]]
        # Project-wide character descriptions can include information gained after the selected cut.
        tags = novel_asset.tags or {}
        details = tags.get("novel_visual_details") or {}
        allowed = ("id", "type", "name", "locked", "appearances")
        entry = {key: asset[key] for key in allowed if key in asset}
        entry.update(
            description=details.get("description", ""), visual_tags=details.get("visual_tags", []),
            aliases=character_aliases(tags),
        )
        if entry["description"] or entry["visual_tags"]:
            entry["curated_visual_details"] = True
        snapshot = {"novel": [image_snapshot(image) for image in novel_images[asset["id"]]]}
        _set_manga_mapping(entry, snapshot, automatic.get(asset["id"]), manga_assets, manga_images)
        assets.append(entry)
        snapshots[asset["id"]] = snapshot
    return {
        **plan, "assets": assets,
        "continuation": {
            **continuation, "page_references": page_refs, "asset_references": snapshots, "source_styles": source_styles,
            "reading_direction": "ltr" if str(direction).lower() == "ltr" else "rtl",
            "adopted_ending": adopted_ending.get("panels", []),
        },
    }


@dataclass(frozen=True)
class ContinuationArt:
    plan: dict
    spec: dict

    @property
    def context(self):
        return self.plan["continuation"]

    @property
    def series_id(self):
        return self.context["series_id"]

    def catalog(self, entries):
        allowed = {asset["id"]: asset for asset in self.plan["assets"]}
        if any(asset["id"] not in allowed for asset in entries):
            raise ValueError("分镜含有不属于此续画方案的资产")
        return [allowed[asset["id"]] for asset in entries]

    @property
    def sources(self):
        return self.spec["sources"]

    def allows_illustration(self, chapter_id, number):
        return number is not None and in_source_cut(
            {"chapter_id": chapter_id, "start": number, "end": number}, self.sources,
        )

    @property
    def reading_direction(self):
        return self.context.get("reading_direction", "rtl")

    def styles(self):
        first = first_planned_episode(self.plan, self.spec)
        pages = {
            f"{row.get('source', 'official')}:{row['id']}": row
            for row in self.context.get("page_references", []) if row.get("official") or first
        }
        return {**pages, **{
            row["id"]: row for row in self.context.get("source_styles", [])
            if row["source"] == "upload" or self.allows_illustration(row["chapter_id"], row["paragraph_number"])
        }}

    async def chapter_order(self, db, panels):
        refs = [ref for panel in panels for ref in panel.get("source_refs", [])]
        sources = self.sources
        if any(not in_source_cut(ref, sources) for ref in refs):
            raise ValueError("分格原文超出此续画方案的选定区间")
        cited = {ref["chapter_id"] for ref in refs}
        order = await source_chapter_order(db, self.series_id, cited)
        if set(order) != cited:
            raise ValueError("分格原文不属于所绑定的原著")
        return order


async def episode_continuation_art(db, episode):
    plan_id = getattr(episode, "continuation_plan_id", None)
    if not plan_id:
        return None
    plan = await db.get(NovelAdaptation, plan_id)
    continuation = plan.payload.get("continuation") if plan and plan.project_id == episode.project_id else None
    if continuation:
        specs = {spec["episode_id"]: spec for spec in plan.payload["episodes"] if spec.get("episode_id")}
        current = episode
        visited = set()
        while current.id not in visited:
            if current.branch_id == continuation["branch_id"] and current.id in specs:
                return ContinuationArt(plan.payload, specs[current.id])
            visited.add(current.id)
            if not current.parent_episode_id:
                break
            parent = await db.get(Episode, current.parent_episode_id)
            if (
                not parent or parent.project_id != episode.project_id or parent.continuation_plan_id != plan_id
                or parent.branch_id == current.branch_id or parent.number != current.number
            ):
                break
            current = parent
    raise ValueError("找不到该话的续画方案")
