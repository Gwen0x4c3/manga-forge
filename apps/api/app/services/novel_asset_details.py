"""Apply deliberate asset-library visual edits to novel drafts."""

from sqlalchemy import select

from app.models.asset import Asset

VISUAL_ASSET_TYPES = ("character", "outfit", "item", "location")


def character_aliases(tags):
    aliases = tags.get("aliases") if isinstance(tags, dict) else None
    return [a.strip() for a in aliases if isinstance(a, str) and a.strip()] if isinstance(aliases, list) else []


async def refresh_visual_details(db, project_id, entries):
    ids = {entry["id"] for entry in entries}
    if not ids:
        return entries
    rows = await db.scalars(
        select(Asset).where(Asset.project_id == project_id, Asset.id.in_(ids))
    )
    library = {asset.id: asset for asset in rows}
    updated = []
    for entry in entries:
        asset = library.get(entry["id"])
        tags = (asset.tags or {}) if asset else {}
        if asset and asset.type == "character":
            aliases = character_aliases(tags)
            if aliases or "aliases" in entry:
                entry = {**entry, "aliases": aliases}
        details = tags.get("novel_visual_details")
        if isinstance(details, dict) and details:
            entry = {**entry, **details}
            if "description" in details or "visual_tags" in details:
                entry["curated_visual_details"] = True
        updated.append(entry)
    return updated
