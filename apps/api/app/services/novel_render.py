"""Render only the adopted designs visible in a novel panel."""

from collections import defaultdict
from mimetypes import guess_type

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select

from app.config import settings
from app.core.provider_runtime import resolve_role_config
from app.core.telemetry import usage_context
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.episode_memory import EpisodeMemory
from app.models.novel import NovelChapter, NovelVolume
from app.services import generation_service, storage_service
from app.services.novel_adaptation import fingerprint
from app.services.novel_art_direction import art_direction, style_reference_note
from app.services.novel_style import resolve_style_references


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


async def design_image(db, episode, run_id, backend, asset, profile, model, style_images=None):
    key = fingerprint([profile, asset.get("design_override", "")])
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
    image = next((i for i in reversed(images) if i.kind == "reference" and is_manual_primary(i)), None)
    if not image:
        image = nearest_illustration(
            [i for i in images if i.kind == "reference" and (i.meta or {}).get("source") == "novel_illustration"], []
        )
    if not image:
        image = next((i for i in images if (i.meta or {}).get("novel_design_key") == key), None)
    if not image and not asset.get("design_override"):
        image = next(
            (i for i in images if i.kind in ("reference", "turnaround") and "novel_design_key" not in (i.meta or {})),
            None,
        )
    if not image:
        description = asset["description"]
        if style_images is None:
            style_images = await load_style_images(db, episode.project_id, profile.get("style_reference_ids", []))
        prompt = (
            f"Create one clear manga design reference of the {asset['type']} named {owner.name}. "
            f"Show its distinguishing visual features clearly. Plain background, no lettering. {description}\n"
            f"Art direction: {art_direction(profile)} {style_reference_note(len(style_images))}"
        )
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


async def render_novel_panels(agent, board, panels, *, resume=False, keep_history=False):
    profile = {k: v for k, v in board["novel_visual_profile"].items() if k not in {"image_backend", "output_language"}}
    binding = resolve_role_config("image_gen")
    backend_key = agent.image_backend_name or binding.provider_key
    model = agent.image_model or (binding.model if not agent.image_backend_name else None)
    if backend_key == "mock":
        raise ValueError("尚未配置生图服务，请选择本机 Codex 或在模型中心配置生图模型")
    if backend_key in ("google_flow_browser", "google_flow"):
        raise ValueError("小说出图请选本机 Codex 或模型中心的官方生图 API，Flow 浏览器自动化已停用。")
    assets = {a["id"]: a for a in board["novel_assets"]}
    style_ids = profile.get("style_reference_ids", [])
    identity_slots = 8 - len(style_ids)
    style_images = None
    originals = defaultdict(list)
    primary_images = {}
    chapter_order = {}
    if assets:
        matched = await agent.db.scalars(
            select(AssetImage)
            .join(Asset)
            .where(
                Asset.project_id == agent.episode.project_id,
                Asset.id.in_(assets),
                AssetImage.kind == "reference",
                (AssetImage.meta["source"].as_string() == "novel_illustration")
                | AssetImage.meta["manual_primary"].as_boolean().is_(True),
            )
            .order_by(AssetImage.created_at, AssetImage.id)
        )
        for image in matched:
            if is_manual_primary(image):
                primary_images[image.asset_id] = image
            if (image.meta or {}).get("source") == "novel_illustration":
                originals[image.asset_id].append(image)
        if originals:
            cited = {r["chapter_id"] for panel in panels for r in panel.get("source_refs", [])}
            rows = await agent.db.execute(
                select(NovelChapter.id, NovelVolume.number, NovelChapter.number)
                .join(NovelVolume)
                .where(NovelVolume.series_id == agent.episode.project_id, NovelChapter.id.in_(cited))
            )
            chapter_order = {cid: (vol, number) for cid, vol, number in rows}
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
        visible = [assets[aid] for aid in dict.fromkeys(panel.get("novel_asset_ids", [])) if aid in assets]
        size = agent.panel_sizes.get(pid, agent.size)
        attached = {
            a["id"]: primary_images.get(a["id"])
            or nearest_illustration(originals[a["id"]], panel.get("source_refs", []), chapter_order)
            for a in visible
        }
        locked = [a for a in visible if a["locked"] or a["id"] in primary_images]
        if len(locked) > identity_slots:
            raise ValueError("本格的锁定资产、手选主图与画风参考图合计超过 8 张，请拆格或减少参考图")
        required_ids = {a["id"] for a in locked}
        optional = [a for a in visible if a["id"] not in required_ids and attached[a["id"]]]
        references = locked + optional[: identity_slots - len(locked)]
        chosen = [attached[a["id"]] for a in references if attached[a["id"]]]
        attached_ids = [image.id for image in chosen]
        source_ids = [image.id for image in chosen if (image.meta or {}).get("source") == "novel_illustration"]
        # The lettering layer can be translated and laid out over the same panel art.
        art = {k: v for k, v in panel.items() if k not in {"dialogue", "on_screen_text"}}
        signature_inputs = [art, profile, visible, size, backend_key, model, attached_ids]
        manual_ids = [image.id for image in chosen if is_manual_primary(image)]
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
        requested_ids = set(panel.get("novel_asset_ids", []))
        if requested_ids.difference(assets):
            raise ValueError("分格引用的资产未包含在本话方案中，请在编辑器重新指定")
        if style_images is None:
            style_images = await load_style_images(agent.db, agent.episode.project_id, style_ids)
        ids, refs, roles = [], [], []
        for asset in references:
            original = attached[asset["id"]]
            cache_key = original.id if original else asset["id"]
            if cache_key not in designs:
                designs[cache_key] = (
                    read_reference(original)
                    if original
                    else await design_image(
                        agent.db, agent.episode, agent.run_id, agent.backend,
                        asset, profile, agent.image_model, style_images,
                    )
                )
            image_id, ref = designs[cache_key]
            ids.append(image_id)
            refs.append(ref)
            roles.append(f"Image {len(refs)}: {asset['type']} reference for {asset['name']}.")
            if is_manual_primary(original):
                roles.append("Use the selected primary image for this asset's identity and recognizable features.")
            elif original:
                roles.append(
                    "Match that character's face, build, hair, and distinctive clothing from the book illustration."
                )
        roles.append(style_reference_note(len(style_images), len(refs)))
        refs.extend(style_images)
        prompt = "\n".join(filter(None, [panel["prompt"], *roles, f"Art direction: {art_direction(profile)}"]))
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
                "reference_asset_ids": [a["id"] for a in references],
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
