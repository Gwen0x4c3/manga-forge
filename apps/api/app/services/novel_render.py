"""Render only the adopted designs visible in a novel panel."""

from collections import defaultdict
from dataclasses import dataclass
from mimetypes import guess_type
from urllib.parse import quote

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select

from app.config import settings
from app.core.provider_runtime import resolve_role_config
from app.core.telemetry import usage_context
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.episode_memory import EpisodeMemory
from app.models.generation_run import GenerationRun
from app.models.novel import NovelChapter, NovelVolume
from app.schemas.novel_adaptation import PanelRenderEdits
from app.services import generation_service, storage_service
from app.services.novel_adaptation import fingerprint
from app.services.novel_art_direction import art_direction, style_reference_note
from app.services.novel_asset_details import refresh_visual_details
from app.services.novel_style import list_style_references, resolve_style_references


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


def uploaded_reference(images):
    for image in images:
        meta = image.meta or {}
        if meta.get("source") == "user_upload" or ("source" not in meta and meta.get("source_mime_type")):
            return image
    return None


async def load_style_images(db, project_id, ids):
    if not ids:
        return []
    images = []
    for reference in await resolve_style_references(db, project_id, ids):
        data = await run_in_threadpool(storage_service.get_object_bytes, settings.MINIO_BUCKET, reference.object_key)
        if not data:
            raise ValueError(f"无法读取画风参考图 {reference.filename}")
        images.append((data, reference.mime_type))
    return images


def design_key(asset, profile):
    return fingerprint([profile, asset["name"], asset["description"], asset.get("visual_tags", [])])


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
        f"Art direction: {art_direction(profile)} {style_reference_note(style_count)}"
    )


async def design_image(
    db, episode, run_id, backend, asset, profile, model, style_images=None, *, confirmed_pending=False,
):
    key = design_key(asset, profile)
    # Serialize first use of this asset across panels, episodes and workers.
    owner = await db.scalar(
        select(Asset).where(Asset.id == asset["id"], Asset.project_id == episode.project_id).with_for_update()
    )
    if not owner:
        raise ValueError(f"找不到本格定稿资产 {asset['name']}")
    images = (
        await db.scalars(
            select(AssetImage)
            .where(AssetImage.asset_id == owner.id)
            .order_by(AssetImage.created_at, AssetImage.id)
            .with_for_update()
        )
    ).all()
    image = find_design(images, asset, profile, confirmed_pending=confirmed_pending)
    if not image:
        description = asset["description"]
        if style_images is None:
            style_images = await load_style_images(db, episode.project_id, profile.get("style_reference_ids", []))
        prompt = design_prompt(asset, profile, len(style_images))
        with usage_context(
            project_id=episode.project_id, episode_id=episode.id, generation_run_id=run_id, operation="novel_design"
        ):
            result = await backend.generate(
                prompt=prompt,
                size=(1024, 1024),
                model=model or None,
                reference_images=style_images or None,
                context={"require_reference_images": bool(style_images)},
            )
        path = storage_service.generate_object_key(f"assets/{owner.id}", "design.png")
        storage_service.upload_file(settings.MINIO_BUCKET, path, result.image_data, "image/png")
        image = AssetImage(
            asset_id=owner.id,
            kind="reference",
            image_path=path,
            meta={"novel_design_key": key, "description": description,
                  "style_reference_ids": profile.get("style_reference_ids", [])},
        )
        db.add(image)
    await db.commit()
    return read_reference(image)


@dataclass
class PanelReference:
    asset: dict
    image: AssetImage | None
    attachment: bool
    confirmed_role: str | None = None

    @property
    def role(self):
        if self.confirmed_role:
            return self.confirmed_role
        if self.attachment and is_manual_primary(self.image):
            return "primary"
        if self.attachment and (self.image.meta or {}).get("source") == "novel_illustration":
            return "illustration"
        return "identity"


def panel_prompt(panel, profile, references, style_count, visible=()):
    roles = []
    for index, reference in enumerate(references, 1):
        asset = reference.asset
        roles.append(f"Image {index}: {asset['type']} reference for {asset['name']}.")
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
    roles.append(style_reference_note(style_count, len(references)))
    return "\n".join(filter(None, [panel["prompt"], *roles, f"Art direction: {art_direction(profile)}"]))


@dataclass
class NovelRenderInputs:
    assets: dict
    profile: dict
    images: dict
    primary: dict
    originals: dict
    chapter_order: dict

    @classmethod
    async def load(cls, db, project_id, board, panels):
        catalog = {asset["id"]: asset for asset in board["novel_assets"]}
        project_assets = (
            await db.scalars(select(Asset.id).where(Asset.project_id == project_id, Asset.id.in_(catalog)))
        ).all() if catalog else []
        if set(project_assets) != set(catalog):
            raise ValueError("本话方案包含不存在或不属于本作品的资产")

        profile = {
            k: v for k, v in board["novel_visual_profile"].items() if k not in {"image_backend", "output_language"}
        }
        images, primary, originals, chapter_order = defaultdict(list), {}, defaultdict(list), {}
        if catalog:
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
        if originals:
            cited = {r["chapter_id"] for panel in panels for r in panel.get("source_refs", [])}
            rows = await db.execute(
                select(NovelChapter.id, NovelVolume.number, NovelChapter.number)
                .join(NovelVolume)
                .where(NovelVolume.series_id == project_id, NovelChapter.id.in_(cited))
            )
            chapter_order = {cid: (volume, number) for cid, volume, number in rows}
        return cls(catalog, profile, images, primary, originals, chapter_order)

    def plan_panel(self, panel):
        edits = PanelRenderEdits.model_validate(panel)
        profile = self.profile
        if edits.novel_style_reference_ids is not None:
            profile = {**profile, "style_reference_ids": edits.novel_style_reference_ids}
        identity_slots = 8 - len(profile.get("style_reference_ids", []))
        requested_ids = list(dict.fromkeys(panel.get("novel_asset_ids", [])))
        if set(requested_ids).difference(self.assets):
            raise ValueError("分格引用的资产未包含在本话方案中，请在编辑器重新指定")
        visible = [self.assets[asset_id] for asset_id in requested_ids]
        sources = panel.get("source_refs", [])

        def attached(asset_id):
            return self.primary.get(asset_id) or nearest_illustration(
                self.originals[asset_id], sources, self.chapter_order,
            )

        def default_image(asset_id):
            return attached(asset_id) or uploaded_reference(self.images[asset_id])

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
            locked = [a for a in visible if a["locked"] or a["id"] in self.primary]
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
    if is_manual_primary(image):
        return "手选主图"
    if meta.get("source") == "novel_illustration":
        return "原著插图"
    if meta.get("novel_design_key"):
        return "生成设定图"
    return "资产参考图"


async def refresh_render_board(db, project_id, board):
    if "novel_assets" not in board:
        return board
    assets = await refresh_visual_details(db, project_id, board["novel_assets"])
    return {**board, "novel_assets": assets}


async def preview_novel_panels(db, project_id, board):
    board = await refresh_render_board(db, project_id, board)
    panels = [panel for page in board["pages"] for panel in page["panels"]]
    inputs = await NovelRenderInputs.load(db, project_id, board, panels)
    style_options = [ref.response() for ref in await list_style_references(db, project_id)]
    styles_by_ids = {}
    previews = []
    for panel in panels:
        visible, profile, asset_refs = inputs.plan_panel(panel)
        style_ids = tuple(profile.get("style_reference_ids", []))
        if style_ids not in styles_by_ids:
            styles_by_ids[style_ids] = await resolve_style_references(db, project_id, list(style_ids))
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
                "style_reference_id": ref.id, "label": ref.filename, "role": None,
                "image_url": ref.response().image_url, "pending": False,
            }
            for ref in style_refs
        )
        previews.append({
            "panel_id": panel["panel_id"], "prompt": panel_prompt(panel, profile, asset_refs, len(style_refs), visible),
            "negative_prompt": panel.get("negative_prompt"), "references": references,
        })
    return {
        "panels": previews,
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


async def render_novel_panels(agent, board, panels, *, resume=False, keep_history=False):
    binding = resolve_role_config("image_gen")
    backend_key = agent.image_backend_name or binding.provider_key
    model = agent.image_model or (binding.model if not agent.image_backend_name else None)
    if backend_key == "mock":
        raise ValueError("尚未配置生图服务，请选择本机 Codex 或在模型中心配置生图模型")
    if backend_key in ("google_flow_browser", "google_flow"):
        raise ValueError("小说出图请选本机 Codex 或模型中心的官方生图 API，Flow 浏览器自动化已停用。")
    inputs = await NovelRenderInputs.load(agent.db, agent.episode.project_id, board, panels)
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
    for panel in panels:
        pid = panel["panel_id"]
        visible, profile, references = inputs.plan_panel(panel)
        size = agent.panel_sizes.get(pid, agent.size)
        style_ids = profile.get("style_reference_ids", [])
        chosen = [ref.image for ref in references if ref.image and ref.attachment]
        attached_ids = [image.id for image in chosen]
        source_ids = [image.id for image in chosen if (image.meta or {}).get("source") == "novel_illustration"]
        # The lettering layer can be translated and laid out over the same panel art.
        art = {k: v for k, v in panel.items() if k not in {"dialogue", "on_screen_text"}}
        signature_inputs = [art, profile, visible, size, backend_key, model, attached_ids]
        manual_ids = [ref.image.id for ref in references if ref.image and ref.role == "primary"]
        if manual_ids:
            signature_inputs.append(manual_ids)
        signature = fingerprint(signature_inputs)
        if pid in existing:
            meta = existing[pid].meta or {}
            previous_key = meta.get("novel_signature")
            reuse = previous_key == signature
            if not reuse and not meta.get("novel_art_version") and not attached_ids:
                old_panel = dict(panel)
                if original_lettering and "dialogue" in panel:
                    old_panel["dialogue"] = [
                        {**line, "text": original_lettering.get(f"{pid}:dialogue:{i}", {}).get("text", line["text"])}
                        for i, line in enumerate(panel["dialogue"])
                    ]
                reuse = previous_key == fingerprint([old_panel, profile, visible, size, backend_key, model])
            if reuse:
                agent.rendered[pid] = existing[pid].image_path
                continue
        style_key = tuple(style_ids)
        if style_key not in style_images_by_ids:
            style_images_by_ids[style_key] = await load_style_images(agent.db, agent.episode.project_id, style_ids)
        style_images = style_images_by_ids[style_key]
        ids, refs = [], []
        for reference in references:
            asset, image = reference.asset, reference.image
            confirmed_pending = reference.confirmed_role is not None
            cache_key = ("image", image.id) if image else (asset["id"], design_key(asset, profile), confirmed_pending)
            if cache_key not in designs:
                designs[cache_key] = (
                    read_reference(image)
                    if image
                    else await design_image(
                        agent.db, agent.episode, agent.run_id, agent.backend,
                        asset, profile, agent.image_model, style_images, confirmed_pending=confirmed_pending,
                    )
                )
            image_id, ref = designs[cache_key]
            ids.append(image_id)
            refs.append(ref)
        prompt = panel_prompt(panel, profile, references, len(style_images), visible)
        refs.extend(style_images)
        context = {"require_reference_images": bool(refs)}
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
                size=size,
                model=agent.image_model or None,
                reference_images=refs or None,
                context=context,
            )
        path = storage_service.generate_object_key(f"generated/{agent.episode.id}", "panel.png")
        storage_service.upload_file(settings.MINIO_BUCKET, path, result.image_data, "image/png")
        agent.last_generated_image = await generation_service.save_generated_image(
            agent.db,
            generation_run_id=agent.run_id,
            episode_id=agent.episode.id,
            panel_id=pid,
            image_path=path,
            meta={
                **result.meta,
                "prompt": panel["prompt"],
                "submitted_prompt": result.meta.get("prompt", prompt),
                "reference_image_ids": ids,
                "reference_asset_ids": [ref.asset["id"] for ref in references],
                "source_illustration_image_ids": source_ids,
                "style_reference_ids": style_ids,
                "source_refs": panel.get("source_refs", []),
                "novel_signature": signature,
                "novel_art_version": 2,
            },
            keep_history=keep_history,
        )
        agent.rendered[pid] = path
    return {
        "rendered": agent.rendered,
        "agent_rendered": list(agent.rendered),
        "fallback_rendered": [],
        "trace": [],
        "total": len(panels),
    }
