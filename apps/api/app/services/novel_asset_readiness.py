"""Suggest consequential visual gaps in the current source cut or storyboard."""

import re
from collections import defaultdict

from sqlalchemy import select

from app.models.asset import Asset
from app.models.novel import NovelFinding
from app.services.novel_asset_details import VISUAL_ASSET_TYPES, refresh_visual_details
from app.services.novel_render import (
    NovelRenderInputs,
    asset_image_url,
    design_prompt,
    find_design,
    is_manual_primary,
    library_reference,
    nearest_illustration,
    refresh_render_board,
)

VISUAL_CUES = re.compile(
    r"外貌|外观|轮廓|颜色|发色|发型|头发|眼睛|瞳|面容|身形|身材|衣领|纹样|"
    r"材质|形状|雕刻|刻着|墙壁|屋顶|髪|服装|容姿|眼鏡|体格|"
    r"\b(?:hair|eyes|eyed|haired|tall|short stature|scar|cloak|uniform|striped|"
    r"wooden|metallic|round|engraved|roof|walls|silhouette)\b",
    re.IGNORECASE,
)
STATUS_RANK = {
    "missing": 0, "generated": 1, "available": 2, "original_design": 2, "book_illustration": 3,
    "user_primary": 4, "pending_design": 5, "selected": 6,
}
TYPE_RANK = {"character": 0, "outfit": 1, "item": 2, "location": 3}
OFFSTAGE = re.compile(r"(?:本人|本段|本场景|本章)(?:未|尚未|没有)(?:出场|登场)|"
                      r"仅(?:被|在对话中|传闻)?提及|只在对话中提到|mentioned only|only mentioned", re.IGNORECASE)


def image_origin(image):
    if not image:
        return "missing"
    meta = image.meta or {}
    if is_manual_primary(image):
        return "user_primary"
    if meta.get("source") == "novel_illustration":
        return "book_illustration"
    if meta.get("source") == "novel_original_design":
        return "original_design"
    if meta.get("novel_design_key"):
        return "generated"
    return "available"


def appearance_ranges(asset, sources):
    return [
        {"chapter_id": source["chapter_id"], "start": number, "end": number}
        for source in sources
        for number in sorted(set(asset.get("appearances", {}).get(source["chapter_id"], [])))
        if source["start"] <= number <= source["end"]
    ]


def precise_details(asset):
    description = asset.get("description", "")
    return (
        bool(asset.get("visual_tags"))
        or bool(description and (asset.get("design_override") or asset.get("curated_visual_details")))
        or bool(VISUAL_CUES.search(description))
    )


def suggestion(asset, occurrences, profile):
    # Each occurrence has its own effective reference (or intentional omission).
    statuses = [entry[2] for entry in occurrences]
    relevant = [entry for entry in occurrences if entry[2] != "omitted"]
    if not relevant:
        return None
    issues = []
    if "missing" in statuses:
        issues.append("missing_reference")
    elif "generated" in statuses:
        issues.append("weak_reference")
    weak_details = not precise_details(asset)
    impacted = [
        entry for entry in relevant
        if entry[2] in {"missing", "generated"} or (weak_details and entry[2] == "pending_design")
    ]
    if impacted and weak_details:
        issues.append("missing_visual_details")
    if not issues:
        return None
    _, _, status, image = min(impacted, key=lambda entry: STATUS_RANK[entry[2]])
    panels = list(dict.fromkeys(pid for pid, _, _, _ in impacted if pid))
    ranges = {}
    for _, sources, _, _ in impacted:
        for source in sources:
            ranges[source["chapter_id"], source["start"], source["end"]] = source
    return {
        "asset_id": asset["id"],
        "name": asset["name"],
        "type": asset["type"],
        "description": asset.get("description", ""),
        "visual_tags": asset.get("visual_tags", []),
        "acting_notes": asset.get("acting_notes", ""),
        "issues": issues,
        "reference_status": status,
        "reference_origin": image_origin(image),
        "panel_ids": panels,
        "source_refs": list(ranges.values()),
        "reference_image_id": image.id if image else None,
        "reference_image_url": asset_image_url(image) if image else None,
        "reference_prompt": design_prompt(asset, profile, len(profile.get("style_reference_ids", []))),
    }


def ranked_suggestions(catalog, occurrences, profile, *, chapter=False):
    ranked = []
    single_appearance_types = {"character", "outfit"} if chapter else VISUAL_ASSET_TYPES
    for asset_id, relevant in occurrences.items():
        asset = catalog[asset_id]
        if asset["type"] not in VISUAL_ASSET_TYPES:
            continue
        # A prop can matter even if it appears in only one panel or source paragraph.
        if not (asset.get("locked") or asset["type"] in single_appearance_types or len(relevant) > 1):
            continue
        item = suggestion(asset, relevant, profile)
        if item:
            item["priority"] = "high" if asset.get("locked") or len(relevant) > 1 else "normal"
            priority = (
                not asset.get("locked"), -len(relevant), TYPE_RANK[asset["type"]],
                STATUS_RANK[item["reference_status"]], asset["name"].casefold(), asset_id,
            )
            ranked.append((priority, item))
    ranked.sort(key=lambda entry: entry[0])
    return [item for _, item in (ranked[:8] if chapter else ranked)]


async def outline_readiness(db, project_id, entries, sources, profile, *, basis="outline", continuation=None):
    source_project = continuation.series_id if continuation else project_id
    if not continuation:
        entries = await refresh_visual_details(db, project_id, entries)
    appearances = {asset["id"]: appearance_ranges(asset, sources) for asset in entries}
    # A character mentioned in conversation may appear on screen later in the same episode.
    # Exclude only those specific references whose evidence explicitly says they are off screen.
    characters = [a["id"] for a in entries if a["type"] == "character" and appearances[a["id"]]]
    if characters:
        records = await db.execute(select(NovelFinding.asset_id, NovelFinding.evidence).where(
            NovelFinding.series_id == source_project, NovelFinding.kind == "character",
            NovelFinding.asset_id.in_(characters),
        ))
        for aid, evidence in records:
            offstage, onscreen = set(), set()
            for point in evidence or []:
                positions = offstage if OFFSTAGE.search(point.get("description", "")) else onscreen
                positions.add((point["chapter_id"], point["paragraph_number"]))
            omit = offstage - onscreen
            appearances[aid] = [ref for ref in appearances[aid] if (ref["chapter_id"], ref["start"]) not in omit]
    catalog = [asset for asset in entries if appearances[asset["id"]]]
    if catalog:
        active = set(await db.scalars(
            select(Asset.id).where(
                Asset.project_id == source_project, Asset.id.in_([asset["id"] for asset in catalog]),
            ),
        ))
        catalog = [asset for asset in catalog if asset["id"] in active]
    if not catalog:
        return {"basis": basis, "suggestions": []}
    board = {"novel_assets": catalog, "novel_visual_profile": profile}
    inputs = await NovelRenderInputs.load(db, project_id, board, [], continuation=continuation)
    occurrences = {}
    for asset in catalog:
        aid = asset["id"]
        occurrences[aid] = []
        for source in appearances[aid]:
            image = (
                inputs.official_images.get(aid)
                or inputs.primary.get(aid)
                or nearest_illustration(inputs.originals[aid], [source])
                or library_reference(inputs.images[aid])
                or find_design(inputs.images[aid], asset, inputs.profile)
            )
            occurrences[aid].append((None, [source], image_origin(image), image))
    return {
        "basis": basis,
        "suggestions": ranked_suggestions(inputs.assets, occurrences, inputs.profile, chapter=basis == "chapter"),
    }


async def storyboard_readiness(db, project_id, board, *, continuation=None):
    board = await refresh_render_board(db, project_id, board, continuation=continuation)
    panels = [panel for page in board["pages"] for panel in page["panels"]]
    inputs = await NovelRenderInputs.load(db, project_id, board, panels, continuation=continuation)
    occurrences = defaultdict(list)
    for panel in panels:
        visible, profile, references = inputs.plan_panel(panel)
        by_id = {reference.asset["id"]: reference for reference in references}
        explicit = panel.get("novel_reference_assets") is not None
        for asset in visible:
            ref = by_id.get(asset["id"])
            image = ref.image if ref else None
            if explicit:
                status = "omitted" if not ref else "selected" if image else "pending_design"
            else:
                # A usable library reference may be absent simply because the panel has no free slot.
                image = image or library_reference(inputs.images[asset["id"]]) or find_design(
                    inputs.images[asset["id"]], asset, profile,
                )
                status = image_origin(image)
            occurrences[asset["id"]].append((panel["panel_id"], panel.get("source_refs", []), status, image))
    return {"basis": "storyboard", "suggestions": ranked_suggestions(inputs.assets, occurrences, inputs.profile)}
