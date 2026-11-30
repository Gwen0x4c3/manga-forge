"""Consolidate confirmed identities in a novel's source memory and visual library."""

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.asset import Asset
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generated_image import GeneratedImage
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelFinding, NovelIllustration, NovelSeries, NovelVolume
from app.models.novel_adaptation import NovelAdaptation
from app.services.novel_adaptation import plan_key


def _union(values: list, incoming: list) -> list:
    result = list(values)
    for value in incoming:
        if value not in result:
            result.append(value)
    return result


def _join_text(first: str | None, second: str | None, separator: str = " | ") -> str | None:
    return separator.join(_union([first] if first else [], [second] if second else [])) or None


def _appearances(first: dict, second: dict) -> dict:
    appearance = {**first}
    for chapter, numbers in second.items():
        appearance[chapter] = sorted(set(appearance.get(chapter, []) + numbers))
    return appearance


def _merge_tags(target: dict, source: dict) -> dict:
    merged = {**source, **target}
    for field, value in target.items():
        incoming = source.get(field)
        if field == "novel_source_appearances" and isinstance(value, dict) and isinstance(incoming, dict):
            merged[field] = _appearances(value, incoming)
        elif isinstance(value, list) and isinstance(incoming, list):
            merged[field] = _union(value, incoming)
        elif isinstance(value, dict) and isinstance(incoming, dict):
            merged[field] = {**incoming, **value}
    return merged


def _catalog(items: list[dict], target: Asset, affected: set[str]) -> list[dict]:
    matching = [item for item in items if item["id"] in affected]
    if not matching:
        return items
    preferred = next((item for item in matching if item["id"] == target.id), matching[0])
    merged = {**preferred, "id": target.id, "name": target.name}
    for item in matching:
        if item is preferred:
            continue
        appearances = _appearances(merged.get("appearances", {}), item.get("appearances", {}))
        merged = {**item, **merged, "locked": bool(merged.get("locked") or item.get("locked"))}
        if "appearances" in merged:
            merged["appearances"] = appearances
    if aliases := (target.tags or {}).get("aliases"):
        merged["aliases"] = aliases
    else:
        merged.pop("aliases", None)
    if target.description is not None and not (merged.get("design_override") or merged.get("curated_visual_details")):
        merged["description"] = target.description
    return [
        merged if item is matching[0] else item
        for item in items if item is matching[0] or item["id"] not in affected
    ]


def _references(items: list[dict], target: Asset, affected: set[str], *, suggestions: bool = False) -> list[dict]:
    by_asset = {}
    priority = {}
    for item in items:
        original_id = item["asset_id"]
        if original_id in affected:
            item = {**item, "asset_id": target.id}
            if "name" in item:
                item["name"] = target.name
        key = item["asset_id"]
        rank = (item.get("confidence", 0),) if suggestions else (
            bool(item.get("image_id") or item.get("role")), original_id == target.id, bool(item.get("image_id")),
        )
        if key not in by_asset or rank > priority[key]:
            by_asset[key] = item
            priority[key] = rank
    values = list(by_asset.values())
    return sorted(values, key=lambda item: item.get("confidence", 0), reverse=True) if suggestions else values


def _remap_ids(ids: list[str], target: Asset, affected: set[str]) -> list[str]:
    return list(dict.fromkeys(target.id if asset_id in affected else asset_id for asset_id in ids))


def _board(board: dict, target: Asset, affected: set[str]) -> dict:
    pages = []
    for page in board.get("pages", []):
        panels = []
        for panel in page["panels"]:
            panel = {**panel}
            if "novel_asset_ids" in panel:
                panel["novel_asset_ids"] = _remap_ids(panel["novel_asset_ids"], target, affected)
            if any(item["asset_id"] in affected for item in panel.get("novel_reference_assets") or []):
                panel["novel_reference_assets"] = _references(panel["novel_reference_assets"], target, affected)
            panels.append(panel)
        pages.append({**page, "panels": panels})
    updated = {**board, "pages": pages}
    if "novel_assets" in board:
        updated["novel_assets"] = _catalog(board["novel_assets"], target, affected)
    return updated


def board_asset_ids(board: dict) -> set[str]:
    ids = {item["id"] for item in board.get("novel_assets", [])}
    for page in board.get("pages", []):
        for panel in page.get("panels", []):
            ids.update(panel.get("novel_asset_ids", []))
            ids.update(choice["asset_id"] for choice in panel.get("novel_reference_assets") or [])
    return ids


def _chapter_findings(
    analysis: dict, target: Asset, affected: set[str], unlinked_keys: set[str],
) -> dict:
    from app.services.novel_understanding import canonical_name, join_evidence

    entries = []
    canonical = None
    named_description = False
    target_name_key = canonical_name(target.name)
    for entry in analysis.get("findings", []):
        linked = entry.get("asset_id")
        name_key = canonical_name(entry["name"])
        if entry["kind"] != "character" or (
            linked not in affected and (linked or name_key not in unlinked_keys)
        ):
            entries.append(entry)
            continue
        if canonical is None:
            canonical = {**entry, "name": target.name, "asset_id": target.id}
            entries.append(canonical)
        else:
            canonical["evidence"] = join_evidence(canonical.get("evidence", []), entry.get("evidence", []))
            canonical["paragraph_numbers"] = sorted(set(
                canonical.get("paragraph_numbers", []) + entry.get("paragraph_numbers", [])
            ))
            canonical["lock_design"] = bool(canonical.get("lock_design") or entry.get("lock_design"))
        if not named_description and name_key == target_name_key:
            canonical["description"] = entry["description"]
            named_description = True
    return {**analysis, "findings": entries}


def _locked(query):
    return query.with_for_update().execution_options(populate_existing=True)


async def merge_novel_characters(
    db: AsyncSession,
    series_id: str,
    target_asset_id: str,
    source_asset_ids: list[str],
    *,
    target_name: str | None = None,
    target_description: str | None = None,
) -> Asset:
    """Merge explicitly identified duplicates into an existing character in the caller's transaction."""
    from app.services.novel_understanding import canonical_name, finding_key, join_evidence

    if not await db.scalar(select(NovelSeries.id).where(NovelSeries.id == series_id).with_for_update()):
        raise HTTPException(404, "小说项目不存在")
    source_ids = list(dict.fromkeys(asset_id for asset_id in source_asset_ids if asset_id != target_asset_id))
    affected = {target_asset_id, *source_ids}
    assets = {
        asset.id: asset for asset in await db.scalars(_locked(
            select(Asset).options(selectinload(Asset.images))
            .where(Asset.project_id == series_id, Asset.id.in_(affected)).order_by(Asset.id)
        ))
    }
    if set(assets) != affected:
        raise HTTPException(404, "部分资产不存在或不属于本作品")
    if any(asset.type != "character" for asset in assets.values()):
        raise HTTPException(422, "仅可合并同一作品中的人物资产")
    target = assets[target_asset_id]
    if not source_ids and target_name is None and target_description is None:
        return target
    sources = [assets[asset_id] for asset_id in source_ids]
    name = target.name if target_name is None else target_name.strip()
    if not canonical_name(name) or len(name) > 255:
        raise HTTPException(422, "请输入有效的合并后人物名称")

    character_findings = list(await db.scalars(_locked(
        select(NovelFinding)
        .where(NovelFinding.series_id == series_id, NovelFinding.kind == "character")
        .order_by(NovelFinding.id)
    )))
    known_names = [name, *(asset.name for asset in assets.values())]
    named_keys = {finding_key("character", value)[1] for value in known_names if canonical_name(value)}
    matching = [
        row for row in character_findings
        if row.asset_id in affected or (row.asset_id is None and row.name_key in named_keys)
    ]
    new_key = finding_key("character", name)[1]
    if any(row.name_key == new_key and row not in matching for row in character_findings):
        raise HTTPException(409, "合并后的名称已关联到另一人物资产")
    existing_names = await db.scalars(_locked(
        select(Asset.name).where(
            Asset.project_id == series_id, Asset.type == "character",
            Asset.id.not_in(affected),
        )
    ))
    if any(canonical_name(other) == canonical_name(name) for other in existing_names):
        raise HTTPException(409, "合并后的名称已关联到另一人物资产")
    unlinked_keys = {canonical_name(value) for value in known_names if canonical_name(value)}
    unlinked_keys.update(canonical_name(row.name) for row in matching)
    plans, memories, queued = await _adaptation_references(db, series_id, affected)

    tags = dict(target.tags or {})
    snippets = dict(target.prompt_snippets or {})
    episodes = dict(target.episode_ids or {})
    description = target.description
    embedding = target.embedding
    aliases = {}
    for asset in [target, *sources]:
        previous = (asset.tags or {}).get("aliases", [])
        aliases_to_check = [asset.name, *(previous if isinstance(previous, list) else [])]
        for alias in aliases_to_check:
            if isinstance(alias, str) and (key := canonical_name(alias)):
                aliases.setdefault(key, alias.strip())
    for row in matching:
        aliases.setdefault(canonical_name(row.name), row.name)
    aliases.pop(canonical_name(name), None)
    for source in sources:
        tags = _merge_tags(tags, source.tags or {})
        for language, snippet in (source.prompt_snippets or {}).items():
            snippets[language] = _join_text(snippets.get(language), snippet, " ")
        episodes = {**(source.episode_ids or {}), **episodes}
        description = _join_text(description, source.description)
        embedding = embedding or source.embedding
    if aliases:
        tags["aliases"] = list(aliases.values())
    else:
        tags.pop("aliases", None)
    if name != target.name or description != target.description or target_description is not None:
        embedding = None
    target.name = name
    target.description = description if target_description is None else target_description
    target.embedding = embedding
    target.tags = tags or None
    target.prompt_snippets = snippets or None
    target.episode_ids = episodes or None

    if matching:
        preferred = next((row for row in matching if row.asset_id == target.id), matching[0])
        evidence = preferred.evidence
        for row in matching:
            if row is not preferred:
                evidence = join_evidence(evidence, row.evidence)
                await db.delete(row)
        await db.flush()  # Release the unique name key before renaming the surviving row.
        preferred.name = name
        preferred.name_key = new_key
        preferred.asset_id = target.id
        preferred.evidence = evidence
        if target_description is not None:
            preferred.description = target_description
        preferred.lock_design = any(row.lock_design for row in matching)

    images = [image for asset in [target, *sources] for image in asset.images]
    primary = next((image for image in images if image.kind != "source_archive" and (image.meta or {}).get(
        "manual_primary"
    )), None)
    for image in images:
        if image.asset_id != target.id:
            image.asset = target
        if primary and image.id != primary.id and (image.meta or {}).get("manual_primary"):
            image.meta = {**image.meta, "manual_primary": False, "is_primary": False}

    children = await db.scalars(_locked(select(Asset).where(
        Asset.project_id == series_id, Asset.parent_asset_id.in_(source_ids), Asset.id.not_in(affected),
    )))
    for child in children:
        child.parent_asset_id = target.id
    if target.parent_asset_id in affected:
        target.parent_asset_id = None

    chapter_scope = select(NovelChapter).join(NovelVolume).where(NovelVolume.series_id == series_id)
    chapters = await db.scalars(_locked(chapter_scope.where(NovelChapter.analysis_status == "completed")))
    for chapter in chapters:
        if chapter.analysis and chapter.analysis.get("findings"):
            updated = _chapter_findings(chapter.analysis, target, affected, unlinked_keys)
            if updated != chapter.analysis:
                chapter.analysis = updated

    pictures = await db.scalars(_locked(
        select(NovelIllustration).join(NovelChapter).join(NovelVolume).where(NovelVolume.series_id == series_id)
    ))
    for picture in pictures:
        if picture.asset_id in affected:
            picture.asset_id = target.id
        if any(item.get("asset_id") in affected for item in picture.suggestions or []):
            picture.suggestions = _references(picture.suggestions, target, affected, suggestions=True)

    for plan in plans:
        catalog = _catalog(plan.payload["assets"], target, affected)
        if catalog != plan.payload["assets"]:
            payload = {**plan.payload, "assets": catalog}
            if "plan_key" in payload:
                payload["plan_key"] = plan_key(payload)
            plan.payload = payload
    for memory in memories:
        memory.content = _board(memory.content, target, affected)
    for run in queued:
        run.params = {**run.params, "storyboard_snapshot": _board(run.params["storyboard_snapshot"], target, affected)}
    await _merge_render_references(db, series_id, target, affected)
    await db.flush()
    if source_ids:
        await db.execute(delete(Asset).where(Asset.project_id == series_id, Asset.id.in_(source_ids)))
    return target


async def _adaptation_references(db: AsyncSession, series_id: str, affected: set[str]):
    project_plans = await db.scalars(_locked(select(NovelAdaptation).where(NovelAdaptation.project_id == series_id)))
    plans = [
        plan for plan in project_plans
        if any(item["id"] in affected for item in plan.payload["assets"])
    ]
    affected_plans = {plan.id for plan in plans}
    episode_ids = select(Episode.id).where(Episode.project_id == series_id, Episode.source == "novel")
    memories = [
        memory for memory in await db.scalars(_locked(
            select(EpisodeMemory).where(
                EpisodeMemory.episode_id.in_(episode_ids),
                EpisodeMemory.type.in_(("storyboard_json", "novel_script_draft")),
            )
        )) if affected.intersection(board_asset_ids(memory.content))
    ]
    affected_episodes = {memory.episode_id for memory in memories}
    runs = await db.scalars(_locked(
        select(GenerationRun).where(
            GenerationRun.episode_id.in_(episode_ids),
            GenerationRun.stage.in_(("novel_adapt", "render", "render_panel")),
            GenerationRun.status.in_(("queued", "running")),
        )
    ))
    queued = []
    for run in runs:
        params = run.params or {}
        snapshot = params.get("storyboard_snapshot")
        if run.status == "running":
            uses_assets = affected.intersection(board_asset_ids(snapshot)) if snapshot else (
                params.get("plan_id") in affected_plans or run.episode_id in affected_episodes
            )
            if uses_assets or affected.intersection(params.get("reference_asset_ids") or []):
                raise HTTPException(409, "相关漫画话正在生成，请在任务结束后合并人物")
        elif snapshot and affected.intersection(board_asset_ids(snapshot)):
            queued.append(run)
    return plans, memories, queued


async def _merge_render_references(db: AsyncSession, series_id: str, target: Asset, affected: set[str]) -> None:
    episode_ids = select(Episode.id).where(Episode.project_id == series_id, Episode.source == "novel")
    images = await db.scalars(_locked(
        select(GeneratedImage).where(GeneratedImage.episode_id.in_(episode_ids))
    ))
    for image in images:
        ids = (image.meta or {}).get("reference_asset_ids") or []
        if affected.intersection(ids):
            image.meta = {**image.meta, "reference_asset_ids": _remap_ids(ids, target, affected)}
