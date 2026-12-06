"""Render novel pages and panel repairs with their adopted visual references."""

import logging
from collections import defaultdict
from dataclasses import dataclass
from mimetypes import guess_type
from urllib.parse import quote

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select

from app.config import settings
from app.core.image_backend import get_image_backend
from app.core.provider_runtime import resolve_role_config
from app.core.telemetry import usage_context
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelVolume
from app.schemas.novel_adaptation import OriginalCharacterDesign, PanelRenderEdits, VisualProfile
from app.services import generation_service, storage_service
from app.services.continuation_art import episode_continuation_art
from app.services.novel_adaptation import apply_project_assets, fingerprint
from app.services.novel_art_direction import art_direction, style_reference_note
from app.services.novel_asset_details import refresh_visual_details
from app.services.novel_epub import IllustrationFormatError, read_raster
from app.services.novel_production import recurring_characters, select_proof_pages
from app.services.novel_style import list_style_references, resolve_style_references

logger = logging.getLogger(__name__)


async def novel_art_run_active(db, episode_id):
    # An adaptation parent owns the queue admission of its render and layout children.
    return bool(await db.scalar(
        select(GenerationRun.id).where(
            GenerationRun.episode_id == episode_id,
            GenerationRun.stage.in_(("novel_adapt", "render", "layout")),
            GenerationRun.status.in_(("queued", "running")),
            GenerationRun.params["novel_parent_run_id"].as_string().is_(None),
        ).limit(1).with_for_update()
    ))


def nearest_illustration(images, source_refs, chapter_order=None):
    chapter_order = chapter_order or {}

    def rank(image):
        meta = image.meta
        position = meta.get("source_paragraph_number") or 1
        distance = min(
            (
                max(r["start"] - position, position - r["end"], 0)
                for r in source_refs
                if r["chapter_id"] == meta.get("source_chapter_id")
            ),
            default=float("inf"),
        )
        # Across chapters prefer the most recent earlier appearance to a later costume or reveal.
        source_position = (meta.get("source_volume_number") or 0, meta.get("source_chapter_number") or 0)
        target = [chapter_order[r["chapter_id"]] for r in source_refs if r["chapter_id"] in chapter_order]

        def book_distance(t):
            volume, chapter = source_position
            if volume == t[0]:
                return source_position > t, 0, abs(t[1] - chapter)
            return source_position > t, abs(t[0] - volume), (-chapter if volume < t[0] else chapter)

        distance_in_book = min((book_distance(t) for t in target), default=(False, 0, 0))
        return (
            distance,
            distance_in_book,
            meta.get("assignment") != "manual",
            -float(meta.get("confidence") or 0),
            image.id,
        )

    return min(images, key=rank, default=None)


def read_reference(image):
    data = storage_service.get_object_bytes(settings.MINIO_BUCKET, image.image_path)
    if not data:
        raise ValueError(f"无法读取参考图 {image.id}")
    return image.id, (
        data,
        (image.meta or {}).get("source_mime_type") or guess_type(image.image_path)[0] or "image/png",
    )


def is_manual_primary(image):
    return bool(image and (image.meta or {}).get("manual_primary"))


def library_reference(images):
    original_design = None
    for image in images:
        meta = image.meta or {}
        if meta.get("source") == "user_upload" or ("source" not in meta and meta.get("source_mime_type")):
            return image
        if meta.get("source") == "novel_original_design":
            original_design = image
    return original_design


def frozen_style_option(pair):
    sid, ref = pair
    return {
        "id": sid, "filename": ref["label"], "source": ref.get("source", "official"),
        "image_url": f"/api/v1/storage/{quote(settings.MINIO_BUCKET, safe='')}/{quote(ref['image_path'])}",
    }


async def render_style_options(db, project_id, ids, official_pages):
    standard_ids = [sid for sid in ids if sid not in official_pages]
    options = {
        ref.id: ref.response().model_dump() for ref in await resolve_style_references(db, project_id, standard_ids)
    }
    options.update((sid, frozen_style_option((sid, official_pages[sid]))) for sid in ids if sid in official_pages)
    return [options[sid] for sid in ids]


async def load_style_images(db, project_id, ids, *, official_pages=None):
    if not ids:
        return []
    official_pages = official_pages or {}
    standard_ids = [sid for sid in ids if sid not in official_pages]
    options = {
        ref.id: (ref.object_key, ref.mime_type) for ref in await resolve_style_references(db, project_id, standard_ids)
    }
    images = []
    for sid in ids:
        if sid in official_pages:
            ref = official_pages[sid]
            path, mime = ref["image_path"], ref["mime_type"]
        else:
            path, mime = options[sid]
        data = await run_in_threadpool(storage_service.get_object_bytes, settings.MINIO_BUCKET, path)
        if not data:
            raise ValueError(f"无法读取画风参考图 {sid}")
        images.append((data, mime))
    return images


def design_key(asset, profile):
    art_profile = {k: v for k, v in profile.items() if k != "max_auto_redraws"}
    return fingerprint([art_profile, asset["name"], asset["description"], asset.get("visual_tags", [])])


def find_design(images, asset, profile, *, confirmed_pending=False):
    key = design_key(asset, profile)
    image = None
    if not confirmed_pending:
        image = next((i for i in reversed(images) if i.kind == "reference" and is_manual_primary(i)), None)
        if not image:
            originals = [
                i for i in images if i.kind == "reference" and (i.meta or {}).get("source") == "novel_illustration"
            ]
            image = nearest_illustration(originals, [])
        if not image:
            image = library_reference(images)
    if not image:
        image = next((i for i in images if (i.meta or {}).get("novel_design_key") == key), None)
    if not image and not asset.get("visual_tags"):
        legacy_key = fingerprint([profile, asset.get("design_override", "")])
        image = next(
            (
                i for i in images
                if (i.meta or {}).get("novel_design_key") == legacy_key
                and (i.meta or {}).get("description") == asset["description"]
            ),
            None,
        )
    if not image and not confirmed_pending and not asset.get("design_override"):
        image = next(
            (i for i in images if i.kind in ("reference", "turnaround") and "novel_design_key" not in (i.meta or {})),
            None,
        )
    return image


def design_prompt(asset, profile, style_count):
    tags = ", ".join(asset.get("visual_tags", []))
    visual_details = f" Visual details: {tags}." if tags else ""
    return (
        f"Create one clear manga design reference of the {asset['type']} named {asset['name']}. "
        f"Show its distinguishing visual features clearly. Plain background, no lettering. "
        f"{asset['description']}{visual_details}\n"
        f"Art direction: {art_direction(profile)} "
        f"{style_reference_note(style_count, follow_manga=profile.get('follow_manga_style'))}"
    )


async def locked_design_images(db, asset_id):
    return (
        await db.scalars(
            select(AssetImage)
            .where(AssetImage.asset_id == asset_id, AssetImage.kind.in_(("reference", "turnaround")))
            .order_by(AssetImage.created_at, AssetImage.id)
            .with_for_update()
        )
    ).all()


async def create_design_reference(
    db, project_id, backend, asset, profile, model, style_images=None, *,
    original: OriginalCharacterDesign | None = None, provider_name: str | None = None,
):
    if style_images is None:
        style_images = await load_style_images(db, project_id, profile.get("style_reference_ids", []))
    prompt = design_prompt(asset, profile, len(style_images))
    size = (1024, 1024)
    meta = {"novel_design_key": design_key(asset, profile), "description": asset["description"],
            "style_reference_ids": profile.get("style_reference_ids", [])}
    if original:
        framing = ("Show one standing figure from head to toe, including footwear and the complete silhouette."
                   if original.framing == "full_body" else
                   "Frame one figure from head to waist. Make the face, hairstyle and upper clothing easy to read.")
        prompt += f"\nCreate an original character design for this adaptation. {framing}"
        if original.design_notes:
            prompt += f"\nAdaptation design choices: {original.design_notes}"
        size = (1024, 1536) if original.framing == "full_body" else (1024, 1024)
        meta.update(source="novel_original_design", source_note="改编原创设定 · " + original.reason,
                    **original.model_dump())
    result = await backend.generate(
        prompt=prompt, size=size, model=model or None, reference_images=style_images or None,
        context={"require_reference_images": bool(style_images)},
    )
    if not result.image_data:
        raise RuntimeError("生图服务未返回图片数据")
    mime_type, extension = "image/png", "png"
    if original:
        try:
            raster = await run_in_threadpool(read_raster, result.image_data)
        except IllustrationFormatError as exc:
            raise RuntimeError(f"作图服务返回的设定图无法读取：{exc}") from exc
        mime_type, extension = raster.media_type, raster.extension
        meta.update(source_mime_type=mime_type, provider=provider_name, model=result.meta.get("model") or model)
    path = storage_service.generate_object_key(f"assets/{asset['id']}", f"design.{extension}")
    image = AssetImage(asset_id=asset["id"], kind="reference", image_path=path, meta=meta)
    db.add(image)
    await db.flush()
    await run_in_threadpool(storage_service.upload_file, settings.MINIO_BUCKET, path, result.image_data, mime_type)
    try:
        await db.commit()
    except Exception:
        try:
            await run_in_threadpool(storage_service.get_minio_client().remove_object, settings.MINIO_BUCKET, path)
        except Exception:
            logger.warning("Could not remove uncommitted design %s", path, exc_info=True)
        raise
    return image


async def continuation_design_image(db, episode, run_id, backend, asset, profile, model, style_images):
    key = fingerprint([asset["id"], design_key(asset, profile)])
    memory = await db.scalar(select(EpisodeMemory).where(
        EpisodeMemory.episode_id == episode.id, EpisodeMemory.type == "continuation_designs",
    ).with_for_update())
    record = (memory.content or {}).get(key) if memory else None
    if not record and episode.parent_episode_id:
        record = await db.scalar(select(EpisodeMemory.content[key]).join(Episode).where(
            Episode.branch_id == episode.branch_id, Episode.source_series_id == episode.source_series_id,
            Episode.project_id == episode.project_id, Episode.number < episode.number, Episode.status == "published",
            EpisodeMemory.type == "continuation_designs",
            EpisodeMemory.content[key]["image_path"].as_string().is_not(None),
        ).order_by(Episode.number.desc()).limit(1))
    if record:
        return read_reference(AssetImage(asset_id=asset["id"], **record))
    style_images = style_images or []
    with usage_context(
        project_id=episode.project_id, episode_id=episode.id, generation_run_id=run_id, operation="novel_design",
    ):
        result = await backend.generate(
            prompt=design_prompt(asset, profile, len(style_images)), size=(1024, 1024), model=model or None,
            reference_images=style_images or None, context={"require_reference_images": bool(style_images)},
        )
    if not result.image_data:
        raise RuntimeError("生图服务未返回图片数据")
    raster = await run_in_threadpool(read_raster, result.image_data)
    path = storage_service.generate_object_key(f"generated/{episode.id}", f"design.{raster.extension}")
    record = {"id": key, "image_path": path, "meta": {"source_mime_type": raster.media_type}}
    if memory:
        memory.content = {**memory.content, key: record}
    else:
        db.add(EpisodeMemory(episode_id=episode.id, type="continuation_designs", content={key: record}))
    await run_in_threadpool(
        storage_service.upload_file, settings.MINIO_BUCKET, path, result.image_data, raster.media_type,
    )
    try:
        await db.commit()
    except Exception:
        try:
            await run_in_threadpool(storage_service.get_minio_client().remove_object, settings.MINIO_BUCKET, path)
        except Exception:
            logger.warning("Could not remove uncommitted design %s", path, exc_info=True)
        raise
    return key, (result.image_data, raster.media_type)


async def design_image(
    db, episode, run_id, backend, asset, profile, model, style_images=None, *,
    confirmed_pending=False, continuation=False,
):
    if continuation:
        return await continuation_design_image(db, episode, run_id, backend, asset, profile, model, style_images)
    # Serialize first use of this asset across panels, episodes and curator requests.
    owner = await db.scalar(
        select(Asset).where(Asset.id == asset["id"], Asset.project_id == episode.project_id).with_for_update()
    )
    if not owner:
        raise ValueError(f"找不到本格定稿资产 {asset['name']}")
    images = await locked_design_images(db, owner.id)
    image = find_design(images, asset, profile, confirmed_pending=confirmed_pending)
    if not image:
        with usage_context(
            project_id=episode.project_id, episode_id=episode.id, generation_run_id=run_id, operation="novel_design"
        ):
            image = await create_design_reference(
                db, episode.project_id, backend, asset, profile, model, style_images,
            )
    else:
        await db.commit()
    return read_reference(image)


async def curate_original_design(db, owner, series, request):
    # The route holds the same asset row lock as design_image until the image is committed.
    entries = {owner.id: {"id": owner.id, "description": "", "locked": False}}
    apply_project_assets(entries, [owner], [])
    asset = entries[owner.id]
    visual_profile = VisualProfile.from_saved(series.visual_profile)
    profile = visual_profile.model_dump(exclude={"image_backend", "output_language", "max_auto_redraws"})
    images = await locked_design_images(db, owner.id)
    image = find_design(images, asset, profile)
    created = image is None
    if created:
        override = visual_profile.image_backend or None
        binding = resolve_role_config("image_gen")
        backend_name = override or binding.provider_key
        validate_novel_backend(override or binding.interface_type)
        model = None if override else binding.model
        backend = get_image_backend(backend_name=override, model=model)
        with usage_context(project_id=owner.project_id, operation="novel_design"):
            image = await create_design_reference(
                db, owner.project_id, backend, asset, profile, model, original=request, provider_name=backend_name,
            )
    else:
        if (image.meta or {}).get("novel_design_key") and not image.meta.get("source"):
            # A compatible design may already have been drawn by a panel worker. Its framing is unknown.
            image.meta = {**image.meta, "source": "novel_original_design", "reason": request.reason,
                          "source_note": "沿用改编生成设定 · " + request.reason}
        await db.commit()
    meta = image.meta or {}
    return {
        "asset_id": owner.id, "status": "created" if created else "reused",
        "image_id": image.id, "image_url": asset_image_url(image), "source": meta.get("source") or "library",
        "framing": meta.get("framing"), "source_note": meta.get("source_note"), "source_url": meta.get("source_url"),
    }


@dataclass
class PanelReference:
    asset: dict
    image: AssetImage | None
    attachment: bool
    confirmed_role: str | None = None

    def key(self, profile):
        if self.image:
            return "asset_image", self.image.id
        return "pending_design", self.asset["id"], design_key(self.asset, profile), self.confirmed_role is not None

    @property
    def role(self):
        if self.confirmed_role:
            return self.confirmed_role
        if self.attachment and is_manual_primary(self.image):
            return "primary"
        if self.attachment and (self.image.meta or {}).get("source") == "novel_illustration":
            return "illustration"
        return "identity"


def panel_prompt(panel, profile, references, style_count, visible=(), *, official_pages=None):
    roles = []
    for index, reference in enumerate(references, 1):
        asset = reference.asset
        roles.append(f"Image {index}: {asset['type']} reference for {asset['name']}.")
        if (getattr(reference.image, "meta", None) or {}).get("official_continuation"):
            roles.append("Use this official manga portrait to preserve the character's face, hair and proportions.")
        if reference.role == "primary":
            roles.append("Use the selected primary image for this asset's identity and recognizable features.")
        elif reference.role == "illustration":
            roles.append(
                "Match that character's face, build, hair, and distinctive clothing from the book illustration."
            )
    for asset in visible:
        if asset.get("curated_visual_details"):
            details = ", ".join(filter(None, [asset["description"], *asset.get("visual_tags", [])]))
            if details:
                roles.append(f"Visual details for {asset['name']}: {details}")
    roles.append(style_reference_note(style_count, len(references), follow_manga=profile.get("follow_manga_style")))
    for index, sid in enumerate(profile.get("style_reference_ids", []), len(references) + 1):
        official = (official_pages or {}).get(sid)
        if official and official.get("official"):
            roles.append(
                f"Image {index}: official manga body page for linework, tones and facial stylization. "
                "Draw the storyboard's cast, action, setting and camera framing."
            )
        elif official and official.get("ending"):
            roles.append(
                f"Image {index}: earlier continuation artwork. Use it for recognizable visual details. "
                "Compose the new shot from the storyboard."
            )
    return "\n".join(filter(None, [panel["prompt"], *roles, f"Art direction: {art_direction(profile)}"]))


@dataclass
class NovelRenderInputs:
    assets: dict
    profile: dict
    images: dict
    primary: dict
    originals: dict
    chapter_order: dict
    official_images: dict
    frozen_styles: dict | None
    style_project_id: str

    @classmethod
    async def load(cls, db, project_id, board, panels, *, continuation=None):
        entries = board["novel_assets"]
        if continuation:
            entries = [
                {k: v for k, v in entry.items() if k not in {"aliases", "appearances", "acting_notes"}}
                for entry in continuation.catalog(entries)
            ]
        catalog = {asset["id"]: asset for asset in entries}
        source_project_id = continuation.series_id if continuation else project_id
        project_assets = (
            await db.scalars(select(Asset.id).where(Asset.project_id == source_project_id, Asset.id.in_(catalog)))
        ).all() if catalog else []
        if set(project_assets) != set(catalog):
            raise ValueError("本话方案包含不存在或不属于本作品的资产")

        excluded = {"image_backend", "output_language", "max_auto_redraws"}
        profile = {k: v for k, v in board["novel_visual_profile"].items() if k not in excluded}
        images, primary, originals, chapter_order = defaultdict(list), {}, defaultdict(list), {}
        official_images = {}
        frozen_styles = None
        if continuation:
            chapter_order = await continuation.chapter_order(db, panels)
            snapshots = continuation.context.get("asset_references", {})
            frozen_styles = continuation.styles()
            for asset_id in catalog:
                candidates = snapshots.get(asset_id, {})
                for row in candidates.get("manga", []):
                    image = AssetImage(
                        asset_id=asset_id, **{**row, "meta": {**row["meta"], "official_continuation": True}},
                    )
                    official_images.setdefault(asset_id, image)
                    images[asset_id].append(image)
                for row in candidates.get("novel", []):
                    meta = row["meta"]
                    if meta.get("source") == "novel_illustration" and not continuation.allows_illustration(
                        meta.get("source_chapter_id"), meta.get("source_paragraph_number"),
                    ):
                        continue
                    image = AssetImage(asset_id=asset_id, **row)
                    images[asset_id].append(image)
                    if image.kind == "reference" and is_manual_primary(image):
                        primary[asset_id] = image
                    if image.kind == "reference" and (image.meta or {}).get("source") == "novel_illustration":
                        originals[asset_id].append(image)
            # Use available official pages within the existing three-style-reference limit.
            style_ids = profile.get("style_reference_ids", [])
            manga_styles = []
            if profile.get("follow_manga_style", True):
                official = [sid for sid, row in frozen_styles.items() if row.get("official")]
                # Older plans included the final page as a default. Prefer an interior page when available.
                manga_styles = [sid for sid in official if not frozen_styles[sid].get("ending")] or official[:1]
            profile["style_reference_ids"] = list(dict.fromkeys(
                [*manga_styles, *(sid for sid in style_ids if sid in frozen_styles)]
            ))[:3]
        elif catalog:
            rows = await db.scalars(
                select(AssetImage)
                .where(AssetImage.asset_id.in_(catalog), AssetImage.kind.in_(("reference", "turnaround")))
                .order_by(AssetImage.created_at, AssetImage.id)
            )
            for image in rows:
                images[image.asset_id].append(image)
                if image.kind != "reference":
                    continue
                if is_manual_primary(image):
                    primary[image.asset_id] = image
                if (image.meta or {}).get("source") == "novel_illustration":
                    originals[image.asset_id].append(image)
        if originals and not continuation:
            cited = {r["chapter_id"] for panel in panels for r in panel.get("source_refs", [])}
            rows = await db.execute(
                select(NovelChapter.id, NovelVolume.number, NovelChapter.number)
                .join(NovelVolume)
                .where(NovelVolume.series_id == project_id, NovelChapter.id.in_(cited))
            )
            chapter_order = {cid: (volume, number) for cid, volume, number in rows}
        return cls(
            catalog, profile, images, primary, originals, chapter_order,
            official_images, frozen_styles, source_project_id,
        )

    def plan_panel(self, panel, *, automatic=False):
        edits = PanelRenderEdits.model_validate(panel)
        profile = self.profile
        if edits.novel_style_reference_ids is not None:
            profile = {**profile, "style_reference_ids": edits.novel_style_reference_ids}
        style_ids = profile.get("style_reference_ids", [])
        if self.frozen_styles is not None and set(style_ids).difference(self.frozen_styles):
            raise ValueError("所选画风参考图不属于此续画区间")
        identity_slots = 8 - len(style_ids)
        requested_ids = list(dict.fromkeys(panel.get("novel_asset_ids", [])))
        if set(requested_ids).difference(self.assets):
            raise ValueError("分格引用的资产未包含在本话方案中，请在编辑器重新指定")
        visible = [self.assets[asset_id] for asset_id in requested_ids]
        sources = panel.get("source_refs", [])

        def attached(asset_id):
            return self.official_images.get(asset_id) or self.primary.get(asset_id) or nearest_illustration(
                self.originals[asset_id], sources, self.chapter_order,
            )

        def default_image(asset_id):
            return attached(asset_id) or library_reference(self.images[asset_id])

        references = []
        if edits.novel_reference_assets is not None:
            for choice in edits.novel_reference_assets:
                asset = self.assets.get(choice.asset_id)
                if asset is None:
                    raise ValueError("所选参考资产未包含在本话方案中")
                image = default_image(choice.asset_id) if choice.role is None else None
                if choice.image_id is not None:
                    image = next((i for i in self.images[choice.asset_id] if i.id == choice.image_id), None)
                    if image is None:
                        raise ValueError("所选参考图不存在或不属于该资产")
                references.append(PanelReference(asset, image, image is not None, choice.role))
        else:
            locked = [a for a in visible if a["locked"] or a["id"] in self.primary or a["id"] in self.official_images]
            if automatic and len(locked) > identity_slots:
                locked.sort(key=lambda a: (a["type"] != "character", default_image(a["id"]) is None))
                locked = locked[:identity_slots]
            optional = [a for a in visible if a not in locked and default_image(a["id"])]
            optional.sort(key=lambda a: attached(a["id"]) is None)
            selected = locked + optional[:max(0, identity_slots - len(locked))]
            for asset in selected:
                image = default_image(asset["id"])
                references.append(PanelReference(asset, image, image is not None))
        if len(references) > identity_slots:
            raise ValueError("本格的资产参考图与画风参考图合计超过 8 张，请拆格或减少参考图")
        for ref in references:
            if ref.image is None:
                ref.image = find_design(
                    self.images[ref.asset["id"]], ref.asset, profile, confirmed_pending=ref.confirmed_role is not None,
                )
        return visible, profile, references


def asset_image_url(image):
    return f"/api/v1/storage/{quote(settings.MINIO_BUCKET, safe='')}/{quote(image.image_path)}"


def asset_image_label(image):
    meta = image.meta or {}
    if meta.get("official_continuation"):
        return "官方漫画角色图"
    if is_manual_primary(image):
        return "手选主图"
    if meta.get("source") == "novel_illustration":
        return "原著插图"
    if meta.get("source") == "novel_original_design":
        return "改编原创设定"
    if meta.get("novel_design_key"):
        return "生成设定图"
    return "资产参考图"


async def refresh_render_board(db, project_id, board, *, episode=None, continuation=None):
    if "novel_assets" not in board:
        return board
    if episode is not None and continuation is None:
        continuation = await episode_continuation_art(db, episode)
    if continuation:
        board = {**board, "reading_direction": continuation.reading_direction}
    assets = (
        continuation.catalog(board["novel_assets"]) if continuation else
        await refresh_visual_details(db, project_id, board["novel_assets"])
    )
    # Acting notes are for writing the script. Exclude them from confirmed image requests and cache keys.
    return {**board, "novel_assets": [{k: v for k, v in asset.items() if k != "acting_notes"} for asset in assets]}


def numbered_pages(board):
    return [
        {**page, "page_number": page.get("page_number") or index}
        for index, page in enumerate(board.get("pages", []), 1) if page.get("panels")
    ]


async def preview_novel_panels(db, project_id, board, size=(1024, 1024), *, episode=None):
    from app.services.page_render import PageArt

    continuation = await episode_continuation_art(db, episode) if episode is not None else None
    board = await refresh_render_board(db, project_id, board, continuation=continuation)
    panels = [panel for page in board["pages"] for panel in page["panels"]]
    inputs = await NovelRenderInputs.load(db, project_id, board, panels, continuation=continuation)
    style_options = (
        list(map(frozen_style_option, inputs.frozen_styles.items())) if inputs.frozen_styles is not None
        else [ref.response() for ref in await list_style_references(db, inputs.style_project_id)]
    )
    styles_by_ids = {}
    previews = []
    reference_tokens = {}
    for panel in panels:
        visible, profile, asset_refs = inputs.plan_panel(panel)
        style_ids = tuple(profile.get("style_reference_ids", []))
        if style_ids not in styles_by_ids:
            styles_by_ids[style_ids] = await render_style_options(
                db, inputs.style_project_id, style_ids, inputs.frozen_styles or {},
            )
        style_refs = styles_by_ids[style_ids]
        references = [
            {
                "kind": "asset", "asset_id": ref.asset["id"], "image_id": ref.image.id if ref.image else None,
                "style_reference_id": None, "label": ref.asset["name"], "role": ref.role,
                "image_url": asset_image_url(ref.image) if ref.image else None, "pending": ref.image is None,
            }
            for ref in asset_refs
        ]
        references.extend(
            {
                "kind": "style", "asset_id": None, "image_id": None,
                "style_reference_id": ref["id"], "label": ref["filename"], "role": None,
                "image_url": ref["image_url"], "pending": False,
            }
            for ref in style_refs
        )
        tokens = [ref.key(profile) for ref in asset_refs] + [("style_image", ref["id"]) for ref in style_refs]
        for token, reference in zip(tokens, references, strict=True):
            reference_tokens.setdefault(token, reference)
        previews.append({
            "panel_id": panel["panel_id"],
            "prompt": panel_prompt(
                panel, profile, asset_refs, len(style_refs), visible, official_pages=inputs.frozen_styles,
            ),
            "negative_prompt": panel.get("negative_prompt"), "references": references,
            "tokens": tokens,
        })
    by_panel = {preview["panel_id"]: preview for preview in previews}
    pages = []
    backend_key = board["novel_visual_profile"].get("image_backend")
    if not backend_key:
        binding = resolve_role_config("image_gen")
        backend_key = getattr(binding, "interface_type", binding.provider_key)
    for page in numbered_pages(board):
        art = PageArt(page, board.get("reading_direction", "ltr"), size, backend=backend_key)
        page_refs = {}
        for panel in page["panels"]:
            preview = by_panel[panel["panel_id"]]
            refs = []
            for token in preview["tokens"]:
                # Stable placeholders let preview share page indexing without downloading reference originals.
                ref = repr(token).encode(), "image/png"
                refs.append(ref)
                page_refs.setdefault(ref, reference_tokens[token])
            art.add_panel(
                panel, preview["prompt"], preview["negative_prompt"], refs, reference_keys=preview["tokens"],
            )
        pages.append({
            "page_number": page["page_number"], "boxes": art.boxes, "size": art.size,
            "prompt": art.prompt, "negative_prompt": art.negative_prompt,
            "references": [page_refs[ref] for ref in art.reference_images],
        })
    for preview in previews:
        preview.pop("tokens")
    return {
        "panels": previews,
        "pages": pages,
        "asset_options": [
            {
                "asset_id": asset_id, "label": asset["name"],
                "images": [
                    {"image_id": image.id, "label": asset_image_label(image), "image_url": asset_image_url(image)}
                    for image in inputs.images[asset_id]
                ],
            }
            for asset_id, asset in inputs.assets.items()
        ],
        "style_options": style_options,
    }


@dataclass
class PlannedPanel:
    panel: dict
    visible: list
    profile: dict
    references: list[PanelReference]
    size: tuple[int, int]
    signature: str
    source_ids: list[str]
    attached_ids: list[str]
    frozen_styles: dict | None
    style_project_id: str

    @classmethod
    def prepare(cls, agent, inputs, panel, backend_key, model, *, automatic=False):
        visible, profile, references = inputs.plan_panel(panel, automatic=automatic)
        size = agent.panel_sizes.get(panel["panel_id"], agent.size)
        attached = [ref.image for ref in references if ref.image and ref.attachment]
        attached_ids = [image.id for image in attached]
        source_ids = [image.id for image in attached if (image.meta or {}).get("source") == "novel_illustration"]
        art = {k: v for k, v in panel.items() if k not in {"dialogue", "on_screen_text"}}
        signature_inputs = [art, profile, visible, size, backend_key, model, attached_ids]
        manual_ids = [ref.image.id for ref in references if ref.image and ref.role == "primary"]
        if manual_ids:
            signature_inputs.append(manual_ids)
        return cls(
            panel, visible, profile, references, size, fingerprint(signature_inputs), source_ids, attached_ids,
            inputs.frozen_styles, inputs.style_project_id,
        )

    def reusable(self, image, original_lettering, backend_key, model):
        if image is None:
            return False
        meta = image.meta or {}
        if meta.get("novel_signature") == self.signature:
            return True
        if meta.get("novel_art_version") or self.attached_ids:
            return False
        old_panel = dict(self.panel)
        if original_lettering and "dialogue" in self.panel:
            pid = self.panel["panel_id"]
            old_panel["dialogue"] = [
                {**line, "text": original_lettering.get(f"{pid}:dialogue:{i}", {}).get("text", line["text"])}
                for i, line in enumerate(self.panel["dialogue"])
            ]
        return meta.get("novel_signature") == fingerprint(
            [old_panel, self.profile, self.visible, self.size, backend_key, model]
        )

    async def prepare_draw(self, agent, style_images_by_ids, designs):
        style_ids = self.profile.get("style_reference_ids", [])
        style_key = tuple(style_ids)
        if style_key not in style_images_by_ids:
            style_images_by_ids[style_key] = await load_style_images(
                agent.db, self.style_project_id, style_ids, official_pages=self.frozen_styles,
            )
        style_images = style_images_by_ids[style_key]
        ids, refs = [], []
        for reference in self.references:
            asset, image = reference.asset, reference.image
            confirmed_pending = reference.confirmed_role is not None
            cache_key = reference.key(self.profile)
            if cache_key not in designs:
                designs[cache_key] = (
                    read_reference(image)
                    if image
                    else await design_image(
                        agent.db, agent.episode, agent.run_id, agent.backend,
                        asset, self.profile, agent.image_model, style_images, confirmed_pending=confirmed_pending,
                        continuation=self.frozen_styles is not None,
                    )
                )
            image_id, ref = designs[cache_key]
            ids.append(image_id)
            refs.append(ref)
        prompt = panel_prompt(self.panel, self.profile, self.references, len(style_images), self.visible,
                              official_pages=self.frozen_styles)
        refs.extend(style_images)
        meta = {
            "prompt": self.panel["prompt"],
            "reference_image_ids": ids,
            "reference_asset_ids": [ref.asset["id"] for ref in self.references],
            "source_illustration_image_ids": self.source_ids,
            "style_reference_ids": style_ids,
            "source_refs": self.panel.get("source_refs", []),
            "novel_signature": self.signature,
            "novel_art_version": 2,
        }
        keys = [ref.key(self.profile) for ref in self.references] + [("style_image", sid) for sid in style_ids]
        return prompt, refs, meta, keys


async def render_novel_pages(agent, board):
    panels = [panel for page in board.get("pages", []) for panel in page.get("panels", [])]
    return await render_novel_panels(agent, board, panels, resume=True, whole_page=True)


def validate_novel_backend(backend_key):
    if backend_key == "mock":
        raise ValueError("尚未配置生图服务，请选择本机 Codex 或在模型中心配置生图模型")
    if backend_key in ("google_flow_browser", "google_flow"):
        raise ValueError("小说出图请选本机 Codex 或模型中心的官方生图 API，Flow 浏览器自动化已停用。")


async def render_novel_panels(agent, board, panels, *, resume=False, keep_history=False, whole_page=False):
    binding = resolve_role_config("image_gen")
    backend_key = agent.image_backend_name or binding.provider_key
    backend_type = agent.image_backend_name or getattr(binding, "interface_type", backend_key)
    model = agent.image_model or (binding.model if not agent.image_backend_name else None)
    validate_novel_backend(backend_key)
    continuation = await episode_continuation_art(agent.db, agent.episode)
    if continuation:
        board = {**board, "reading_direction": continuation.reading_direction}
    inputs = await NovelRenderInputs.load(agent.db, agent.episode.project_id, board, panels, continuation=continuation)
    style_images_by_ids = {}
    designs = {}
    existing = {}
    original_lettering = {}
    if resume:
        existing = {g.panel_id: g for g in await generation_service.get_generated_images(agent.db, agent.episode.id)}
        if any(not (g.meta or {}).get("novel_art_version") for g in existing.values()):
            saved = await agent.db.scalar(
                select(EpisodeMemory).where(
                    EpisodeMemory.episode_id == agent.episode.id,
                    EpisodeMemory.type == "novel_lettering",
                )
            )
            original_lettering = (saved.content if saved else {}).get("slots", {})
    agent._compute_panel_sizes(board)

    run = await agent.db.get(GenerationRun, agent.run_id) if whole_page else None
    automatic = run is not None and "auto_redraw_limit" in (run.params or {})
    if automatic:
        for aid in recurring_characters(board["pages"]):
            asset = inputs.assets.get(aid)
            if asset and asset["type"] == "character":
                inputs.assets[aid] = {**asset, "locked": True}

    def plan(panel):
        return PlannedPanel.prepare(agent, inputs, panel, backend_key, model, automatic=automatic)

    def reusable(panel_plan, *, page_signature=None):
        existing_image = existing.get(panel_plan.panel["panel_id"])
        if existing_image is None:
            return False
        saved_page_signature = (existing_image.meta or {}).get("page_signature")
        if saved_page_signature and page_signature:
            return saved_page_signature == page_signature
        return panel_plan.reusable(existing_image, original_lettering, backend_key, model)

    adopted_sample_pages = 0
    if whole_page:
        from app.services.page_render import PageArt, adopt_sample_page, draw_page

        pages = numbered_pages(board)
        is_sample = bool(run and (run.params or {}).get("sample_page_number"))
        if automatic:
            key = fingerprint([inputs.profile, backend_key, model])
            new_style = not run.params.get("pages_done") and run.params.get("proof_style") != key
            if "proof_pages" not in run.params or new_style:
                established = await agent.db.scalar(select(GenerationRun.id).join(Episode).where(
                    Episode.project_id == agent.episode.project_id, Episode.branch_id == agent.episode.branch_id,
                    GenerationRun.stage == "render", GenerationRun.status == "succeeded",
                    GenerationRun.params["verified_style"].as_string() == key,
                ).limit(1))
                proof = select_proof_pages({**board, "pages": pages}, established=bool(established))
                run.params = {**run.params, "proof_pages": proof, "proof_style": key}
                await agent.db.commit()
            proof = run.params["proof_pages"]
            ranks = {number: rank for rank, number in enumerate(proof)}
            pages.sort(key=lambda p: (ranks.get(p["page_number"], len(ranks)), p["page_number"]))
        samples = {}
        if not is_sample:
            rows = await agent.db.scalars(select(GenerationRun.params).where(
                GenerationRun.episode_id == agent.episode.id, GenerationRun.stage == "render",
                GenerationRun.status == "succeeded",
                GenerationRun.params["sample_page_signature"].as_string().is_not(None),
            ).order_by(GenerationRun.finished_at.desc(), GenerationRun.id.desc()))
            for receipt in rows:
                samples.setdefault(receipt["sample_page_signature"], receipt["sample_panel_images"])
        for completed, page in enumerate(pages):
            plans = [plan(panel) for panel in page["panels"]]
            reading_direction = board.get("reading_direction", "ltr")
            signature = fingerprint([
                "novel_page_art", page["page_number"], page.get("layout"), reading_direction, agent.size,
                [panel_plan.signature for panel_plan in plans],
            ])
            reuse = not is_sample and all(reusable(p, page_signature=signature) for p in plans)
            if automatic and not reuse:
                # The board is frozen for this job. Retain completed pages even after a provider change on retry.
                reuse = all((image := existing.get(p.panel["panel_id"])) is not None
                            and image.generation_run_id == run.id and (image.meta or {}).get("page_art_path")
                            for p in plans)
            if reuse or signature in samples:
                if reuse:
                    for panel_plan in plans:
                        pid = panel_plan.panel["panel_id"]
                        agent.rendered[pid] = existing[pid].image_path
                else:
                    await adopt_sample_page(agent, samples[signature])
                    adopted_sample_pages += 1
                if automatic:
                    checks = dict(run.params.get("proof_results", {}))
                    if page["page_number"] in proof:
                        checks.setdefault(str(page["page_number"]), {"status": "reused"})
                    run.params = {**run.params, "pages_completed": completed + 1,
                                  "proof_results": checks,
                                  "pages_done": [p["page_number"] for p in pages[:completed + 1]]}
                    await agent.db.commit()
                continue
            if run:
                params = dict(run.params or {})
                params.pop("current_page_request", None)
                run.params = {**params, "page_count": len(pages), "pages_completed": completed,
                              "preparing_page_number": page["page_number"]}
                if automatic:
                    run.params = {**run.params, "pages_done": [p["page_number"] for p in pages[:completed]]}
                await agent.db.commit()
            art = PageArt(page, reading_direction, agent.size, backend=backend_type)
            metas = []
            for panel_plan in plans:
                prompt, refs, meta, keys = await panel_plan.prepare_draw(agent, style_images_by_ids, designs)
                panel = panel_plan.panel
                art.add_panel(panel, prompt, panel.get("negative_prompt"), refs, reference_keys=keys)
                metas.append(meta)
            await draw_page(agent, art, metas=metas, signature=signature)
        if run:
            # A resumed render can finish by reusing the remaining pages without a new image request.
            run.params = {**{k: v for k, v in (run.params or {}).items()
                             if k not in ("preparing_page_number", "current_page_request")},
                          "page_count": len(pages), "pages_completed": len(pages)}
            if automatic:
                verdicts = {v["status"] for v in run.params.get("proof_results", {}).values()}
                if key == run.params["proof_style"] and verdicts & {"passed", "corrected"} and not (
                    verdicts & {"flagged", "unverified"}
                ):
                    run.params = {**run.params, "verified_style": key}
            await agent.db.commit()
    else:
        for panel in panels:
            panel_plan = plan(panel)
            pid = panel["panel_id"]
            if reusable(panel_plan):
                agent.rendered[pid] = existing[pid].image_path
                continue
            prompt, refs, meta, _ = await panel_plan.prepare_draw(agent, style_images_by_ids, designs)
            with usage_context(
                project_id=agent.episode.project_id,
                episode_id=agent.episode.id,
                generation_run_id=agent.run_id,
                operation="image_generate",
                panel_id=pid,
            ):
                result = await agent.backend.generate(
                    prompt=prompt,
                    negative_prompt=panel.get("negative_prompt"),
                    size=panel_plan.size,
                    model=agent.image_model or None,
                    reference_images=refs or None,
                    context={"require_reference_images": bool(refs)},
                )
            path = storage_service.generate_object_key(f"generated/{agent.episode.id}", "panel.png")
            storage_service.upload_file(settings.MINIO_BUCKET, path, result.image_data, "image/png")
            agent.last_generated_image = await generation_service.save_generated_image(
                agent.db,
                generation_run_id=agent.run_id,
                episode_id=agent.episode.id,
                panel_id=pid,
                image_path=path,
                meta={**result.meta, **meta, "submitted_prompt": result.meta.get("prompt", prompt)},
                keep_history=keep_history,
            )
            agent.rendered[pid] = path
    return {
        "rendered": agent.rendered,
        "agent_rendered": list(agent.rendered),
        "fallback_rendered": [],
        "trace": [],
        "total": len(panels),
        "adopted_sample_pages": adopted_sample_pages,
    }
