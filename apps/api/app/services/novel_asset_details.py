"""Apply deliberate asset-library visual edits to novel drafts."""

from sqlalchemy import select

from app.models.asset import Asset

VISUAL_ASSET_TYPES = ("character", "outfit", "item", "location")


async def refresh_visual_details(db, project_id, entries):
    ids = {entry["id"] for entry in entries}
    if not ids:
        return entries
    rows = await db.scalars(
        select(Asset).where(Asset.project_id == project_id, Asset.id.in_(ids))
    )
    edits = {
        asset.id: (asset.tags or {}).get("novel_visual_details")
        for asset in rows
    }
    updated = []
    for entry in entries:
        details = edits.get(entry["id"])
        if isinstance(details, dict) and details:
            entry = {**entry, **details, "curated_visual_details": True}
        updated.append(entry)
    return updated
