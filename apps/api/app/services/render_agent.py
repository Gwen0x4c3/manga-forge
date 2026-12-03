from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from app.config import settings
from app.core.image_backend import get_image_backend
from app.core.llm import get_raw_openai_client
from app.models.asset import Asset
from app.models.asset_image import AssetImage
from app.models.generated_image import GeneratedImage
from app.models.pit import Pit
from app.models.project import Project
from app.services import asset_service, generation_service, memory_service, storage_service
from app.services.novel_art_direction import style_reference_note

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.models.episode import Episode

logger = logging.getLogger(__name__)

MAX_AGENT_STEPS = 40
MAX_REFERENCES_PER_PANEL = 8
DEFAULT_PANEL_NEGATIVE = "speech bubble, text, dialogue balloon, watermark, signature, blurry"

RENDER_AGENT_SYSTEM_PROMPT = """You are the rendering director agent of a manga continuation pipeline. \
You plan visually consistent panels for a manga page illustrator.

Workflow for every episode:
1. RESEARCH FIRST — before generating anything, inspect story and visual assets:
   - call search_story_memories with the episode synopsis to recall key continuity details
   - call list_open_pits to know which foreshadowing details must stay visually accurate
   - call search_assets for every character, location, key item, and style appearing in the panels
   - call get_asset_references for matched assets to check available reference sheets / thumbnails
2. THEN PLAN — call plan_panel once for every requested panel in the storyboard, in order:
   - Pass relevant character/item/location/style asset IDs in `reference_asset_ids` to anchor visuals.
   - Describe the one visible instant at the scripted shot scale. In a close or medium shot of a person, \
use only the appearance details in view. Keep feet, distant scenery and offscreen props out of that shot brief.
   - In an open reveal, compose the discovery first, and keep its lead-in and consequence subordinate. \
Use identity sheets for likeness; the staging and current emotion come from the storyboard.
   - Keep raw artwork free of speech bubbles or text (`negative_prompt`: "speech bubble, text, watermark, blurry").

Rules:
- Every requested panel_id must be planned exactly once. Never invent panel ids.
- Prefer attaching reference_asset_ids whenever an asset exists.
- Act directly through tools without verbose commentary; finish with a one-line summary once all panels are planned."""

TOOL_DEFINITIONS = [
    {
        "type": "function",
        "function": {
            "name": "search_assets",
            "description": (
                "Search project assets (characters, outfits, locations, items, styles) by keyword. "
                "Returns asset_id, name, type, description and visual tags."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Keyword to match asset name/description (empty returns top assets)",
                    },
                    "asset_type": {
                        "type": "string",
                        "description": "Optional type filter: character|outfit|location|item|style",
                    },
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_asset_references",
            "description": (
                "List reference images (character sheets, turnarounds, thumbnails, style refs) "
                "attached to an asset."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "asset_id": {"type": "string"},
                },
                "required": ["asset_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_story_memories",
            "description": "Semantic/keyword search over past episode summaries and events for visual continuity.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_open_pits",
            "description": "List unresolved foreshadowing (pits) that must stay visually consistent in new panels.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "plan_panel",
            "description": (
                "Record the artwork prompt and relevant asset IDs for one panel of a whole manga page."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "panel_id": {"type": "string", "description": "Panel id from the storyboard, e.g. '1-1'"},
                    "prompt": {
                        "type": "string",
                        "description": "Final English image prompt enriched with asset visuals & manga style",
                    },
                    "negative_prompt": {"type": "string", "description": "Things to avoid (e.g. speech bubbles, text)"},
                    "reference_asset_ids": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (
                            "Asset ids (characters, items, locations, style) whose reference images "
                            "and descriptions anchor this panel"
                        ),
                    },
                },
                "required": ["panel_id", "prompt"],
            },
        },
    },
]


class RenderAgent:
    """Tool-calling agent that researches story context and asset references,
    then renders each complete storyboard page through the configured image backend."""

    def __init__(
        self,
        db: AsyncSession,
        episode: Episode,
        run_id: str,
        image_backend_name: str | None,
        image_model: str | None,
        image_size: str,
    ):
        self.db = db
        self.episode = episode
        self.run_id = run_id
        self.image_backend_name = image_backend_name
        self.image_model = image_model
        self.image_size = image_size
        w, h = (image_size or "1024x1024").split("x")
        self.size = (int(w), int(h))
        self.panel_sizes: dict[str, tuple[int, int]] = {}
        self.rendered: dict[str, str] = {}
        self.page_image_requests = 0
        self.last_generated_image: GeneratedImage | None = None
        self.trace: list[dict] = []
        self.art_style: str = ""
        self.style_asset_id: str | None = None
        self.style_pinned = False
        self._db_lock = asyncio.Lock()
        self._render_sem = asyncio.Semaphore(4)
        self.backend = get_image_backend(backend_name=image_backend_name, model=image_model)

    async def _load_style_context(self) -> None:
        project = (
            await self.db.execute(select(Project).where(Project.id == self.episode.project_id).limit(1))
        ).scalar_one_or_none()
        if project and project.canon_rules:
            self.art_style = ((project.canon_rules or {}).get("story_bible") or {}).get("art_style", "")
        primary = AssetImage.active().where(
            AssetImage.asset_id == Asset.id, AssetImage.meta["manual_primary"].as_boolean().is_(True),
        ).exists()
        row = (await self.db.execute(
            select(Asset, primary.label("pinned"))
            .where(Asset.project_id == self.episode.project_id, Asset.type == "style")
            .order_by(primary.desc(), Asset.id).limit(1)
        )).first()
        if row:
            style_asset, pinned = row
            self.style_asset_id = style_asset.id
            self.style_pinned = bool(pinned)
            if (pinned or not self.art_style) and style_asset.description:
                self.art_style = style_asset.description

    def _compute_panel_sizes(self, storyboard: dict) -> None:
        if self.size != (1024, 1024):
            return
        from app.core.layout_engine import LayoutEngine

        engine = LayoutEngine()
        for page in storyboard.get("pages", []):
            p_list = page.get("panels", [])
            if not p_list:
                continue
            boxes = engine._apply_layout(page.get("layout", ""), len(p_list))
            for panel, (_px, _py, pw, ph) in zip(p_list, boxes):
                pid = panel.get("panel_id")
                if pid and pw > 0 and ph > 0:
                    ratio = pw / ph
                    if ratio >= 1.25:
                        self.panel_sizes[pid] = (int(round(1024 * min(ratio, 2.0))), 1024)
                    elif ratio <= 0.80:
                        self.panel_sizes[pid] = (1024, int(round(1024 / max(ratio, 0.5))))
                    else:
                        self.panel_sizes[pid] = (1024, 1024)

    async def run(self, storyboard: dict) -> dict:
        pages = [
            {**page, "page_number": page.get("page_number") or index}
            for index, page in enumerate(storyboard.get("pages", []), 1) if page.get("panels")
        ]
        panels = [panel for page in pages for panel in page["panels"]]
        if not panels:
            raise ValueError("Storyboard has no panels")

        if self.episode.source == "novel" and "novel_visual_profile" in storyboard:
            from app.services.novel_render import render_novel_pages

            return await render_novel_pages(self, storyboard)
        if getattr(self.episode, "continuation_plan_id", None):
            raise ValueError("请先生成或恢复续画分镜")

        from app.services.page_render import PageArt, draw_page

        await self._load_style_context()
        direction = storyboard.get("reading_direction", "ltr")
        existing = {
            image.panel_id: image
            for image in await generation_service.get_generated_images(self.db, self.episode.id)
        }
        assets = await self._project_assets()
        pending = []
        for page in pages:
            auto_ids = {panel["panel_id"]: self._matched_asset_ids(panel, assets) for panel in page["panels"]}
            previous = [existing.get(panel["panel_id"]) for panel in page["panels"]]
            page_paths = {(image.meta or {}).get("page_art_path") if image else None for image in previous}
            if len(page_paths) == 1 and None not in page_paths:
                signature = await self._page_signature(
                    page,
                    direction,
                    [asset_id for ids in auto_ids.values() for asset_id in ids]
                    + [
                        asset_id
                        for image in previous
                        for asset_id in (image.meta or {}).get("reference_asset_ids", [])
                    ],
                )
                if all(
                    (image.meta or {}).get("page_signature") == signature
                    and (not self.style_pinned or image.meta.get("reference_image_ids"))
                    for image in previous
                ):
                    self.rendered.update({image.panel_id: image.image_path for image in previous})
                    continue
            pending.append((page, auto_ids))

        plans = await self._plan_panels(storyboard, [panel for page, _ in pending for panel in page["panels"]])
        fallback = []
        backend_key = getattr(self.backend, "backend_type", self.image_backend_name)
        for page, auto_ids in pending:
            art = PageArt(page, direction, self.size, backend=backend_key)
            metas = []
            for panel in page["panels"]:
                panel_id = panel["panel_id"]
                plan = plans.get(panel_id)
                if plan is None:
                    fallback.append(panel_id)
                    plan = {}
                prompt = plan.get("prompt") or self._mechanical_prompt(panel)
                negative = plan.get("negative_prompt") or panel.get("negative_prompt") or DEFAULT_PANEL_NEGATIVE
                automatic_ids = auto_ids[panel_id]
                supplied_ids = plan.get("reference_asset_ids") or []
                reference_ids, reference_images, context, names, image_labels = await self._reference_context(
                    panel_id, [*automatic_ids, *supplied_ids],
                )
                context_parts = [
                    self.art_style,
                    ", ".join(context["style_tags"]),
                    "; ".join(f"image {index} shows {label}" for index, label in enumerate(image_labels, 1)),
                    *(
                        f"{entry['name']}: {entry.get('appearance') or entry.get('description') or ''}"
                        for key in ("characters", "items", "locations")
                        for entry in context[key]
                    ),
                ]
                prompt = ". ".join(part for part in [prompt, *context_parts] if part)
                art.add_panel(panel, prompt, negative, reference_images)
                metas.append({
                    "prompt": prompt,
                    "negative_prompt": negative,
                    "reference_assets": names,
                    "reference_asset_ids": reference_ids,
                    "reference_image_ids": context["reference_image_ids"],
                    "rendered_by": "agent" if panel_id in plans else "fallback",
                })
            signature = await self._page_signature(
                page, direction, [asset_id for meta in metas for asset_id in meta["reference_asset_ids"]],
            )
            await draw_page(self, art, metas=metas, signature=signature)

        return {
            "rendered": self.rendered,
            "agent_rendered": [pid for pid in self.rendered if pid not in fallback],
            "fallback_rendered": fallback,
            "total": len(panels),
            "trace": self.trace,
        }

    async def _page_signature(self, page: dict, direction: str, asset_ids: list[str]) -> str:
        assets, images = await self._load_reference_assets(sorted(set(asset_ids)))
        asset_state = [
            {
                "id": asset.id,
                "name": asset.name,
                "type": asset.type,
                "description": asset.description,
                "tags": asset.tags,
                "images": [
                    [image.id, image.image_path, image.kind, image.meta]
                    for image in sorted(images.get(asset.id, []), key=lambda image: image.id)
                ],
            }
            for asset in assets
            if not (self.style_pinned and asset.type == "style" and asset.id != self.style_asset_id)
        ]
        page_art_inputs = {
            **page,
            "panels": [{k: v for k, v in panel.items() if k not in {"dialogue", "on_screen_text"}}
                       for panel in page["panels"]],
        }
        signature_data = [
            "continuation-page-v1", page_art_inputs, direction, self.size,
            getattr(self.backend, "_backend_name", self.image_backend_name),
            getattr(self.backend, "_default_model", self.image_model),
            self.art_style, asset_state,
        ]
        return hashlib.sha256(json.dumps(signature_data, sort_keys=True).encode()).hexdigest()

    async def _plan_panels(self, storyboard: dict, panels: list[dict]) -> dict[str, dict]:
        if not panels:
            return {}
        panel_ids = {panel["panel_id"] for panel in panels}
        plans: dict[str, dict] = {}
        brief = self._build_brief(storyboard, panels)
        messages: list[dict] = [
            {"role": "system", "content": RENDER_AGENT_SYSTEM_PROMPT},
            {"role": "user", "content": brief},
        ]

        from app.core.llm import get_active_llm_config
        from app.core.telemetry import usage_context

        nudged_missing = False
        try:
            client = get_raw_openai_client()
            llm_cfg = get_active_llm_config("main_llm")
            for step in range(MAX_AGENT_STEPS):
                with usage_context(
                    project_id=self.episode.project_id,
                    episode_id=self.episode.id,
                    generation_run_id=self.run_id,
                    operation="render_plan",
                ):
                    response = await client.chat.completions.create(
                        model=llm_cfg.model,
                        messages=messages,
                        tools=TOOL_DEFINITIONS,
                        max_tokens=llm_cfg.max_tokens,
                    )
                message = response.choices[0].message
                tool_calls = getattr(message, "tool_calls", None) or []

                if not tool_calls:
                    remaining_ids = [p.get("panel_id") for p in panels if p.get("panel_id") not in plans]
                    if remaining_ids and not nudged_missing:
                        nudged_missing = True
                        messages.append({"role": "assistant", "content": message.content or ""})
                        messages.append(
                            {
                                "role": "user",
                                "content": (
                                    f"Incomplete: {len(remaining_ids)} panel(s) still unplanned: {remaining_ids}. "
                                    "Call plan_panel for each remaining panel_id now."
                                ),
                            }
                        )
                        continue
                    break

                messages.append(
                    {
                        "role": "assistant",
                        "content": message.content or "",
                        "tool_calls": [
                            {
                                "id": tc.id,
                                "type": "function",
                                "function": {
                                    "name": tc.function.name,
                                    "arguments": tc.function.arguments,
                                },
                            }
                            for tc in tool_calls
                        ],
                    }
                )
                # Execute batched tool calls concurrently (DB access serialized via self._db_lock)
                results = await asyncio.gather(
                    *(self._execute(tc.function.name, tc.function.arguments, panel_ids, plans) for tc in tool_calls)
                )
                for tc, result in zip(tool_calls, results):
                    self.trace.append({"tool": tc.function.name, "args": tc.function.arguments[:200]})
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": tc.id,
                            "content": json.dumps(result, ensure_ascii=False, default=str)[:4000],
                        }
                    )

                if panel_ids == plans.keys():
                    break
        except Exception:
            logger.warning("Render agent planning failed; using storyboard prompts", exc_info=True)
        return plans

    def _build_brief(self, storyboard: dict, panels: list[dict]) -> str:
        lines = [
            "Plan the following panels for whole-page manga artwork.",
            f"Title: {storyboard.get('title', '')}",
            f"Synopsis: {storyboard.get('synopsis', '')}",
            f"Series Art Style: {self.art_style or 'Manga style, consistent character designs and ink linework'}",
            "",
            "Panels to plan (in order):",
        ]
        reveal_ids = {page["panels"][1]["panel_id"] for page in storyboard.get("pages", [])
                      if page.get("layout") == "3_reveal" and len(page.get("panels", [])) == 3}
        for p in panels:
            chars = ", ".join(
                c.get("name", "")
                + (f" [outfit: {c.get('outfit')}]" if c.get("outfit") else "")
                + (f" [emotion: {c.get('emotion')}]" if c.get("emotion") else "")
                + (f" [pose: {c.get('posture')}]" if c.get("posture") else "")
                for c in p.get("characters", [])
            )
            items = ", ".join(str(it) for it in (p.get("items") or []))
            loc = p.get("location") or ""
            dialogue = " / ".join(d.get("text", "") for d in p.get("dialogue", [])[:3])
            base_prompt = p.get("prompt", "")
            if p.get("panel_id") in reveal_ids:
                lines.append("The following shot is the dominant, open reveal on its page.")
            lines.append(
                f"- {p.get('panel_id')}: base_prompt={base_prompt!r}; scene={p.get('scene', '')}; "
                f"location={loc}; items=[{items}]; characters=[{chars}]; "
                f"camera={p.get('camera', '')}; mood={p.get('mood', '')}; dialogue_context: {dialogue}"
            )
        return "\n".join(lines)

    async def _execute(self, name: str, arguments: str, panel_ids: set[str], plans: dict[str, dict]) -> Any:
        try:
            args = json.loads(arguments or "{}")
        except json.JSONDecodeError:
            return {"error": "invalid tool arguments"}

        if not isinstance(args, dict):
            return {"error": "invalid tool arguments"}

        if name == "plan_panel":
            panel_id = args.get("panel_id")
            prompt = args.get("prompt")
            if not isinstance(panel_id, str) or panel_id not in panel_ids:
                return {"error": "unknown panel id"}
            if not isinstance(prompt, str) or not prompt.strip():
                return {"error": "a nonempty artwork prompt is required"}
            if panel_id in plans:
                return {"status": "already_planned"}
            ref_ids = args.get("reference_asset_ids")
            negative = args.get("negative_prompt")
            ref_ids = [ref for ref in ref_ids if isinstance(ref, str)] if isinstance(ref_ids, list) else []
            plans[panel_id] = {
                "prompt": prompt.strip(),
                "negative_prompt": negative if isinstance(negative, str) else None,
                "reference_asset_ids": ref_ids,
            }
            return {"status": "planned"}

        handlers = {
            "search_assets": lambda: self._tool_search_assets(str(args.get("query", "")), args.get("asset_type")),
            "get_asset_references": lambda: self._tool_asset_references(str(args.get("asset_id", ""))),
            "search_story_memories": lambda: self._tool_search_memories(str(args.get("query", ""))),
            "list_open_pits": lambda: self._tool_open_pits(),
        }
        handler = handlers.get(name)
        if handler is None:
            return {"error": f"unknown tool {name}"}
        try:
            return await handler()
        except Exception as exc:
            logger.warning("Render agent tool %s failed: %s", name, exc, exc_info=True)
            return {"error": str(exc)[:300]}

    async def _tool_search_assets(self, query: str, asset_type: str | None) -> list[dict]:
        stmt = select(Asset).where(Asset.project_id == self.episode.project_id)
        if asset_type:
            stmt = stmt.where(Asset.type == asset_type)
        async with self._db_lock:
            all_rows = list((await self.db.execute(stmt)).scalars().all())

        q = query.strip().lower()
        if q:
            matched: list[Asset] = []
            for a in all_rows:
                tags = a.tags or {}
                hay = " ".join(
                    [
                        a.name or "",
                        a.description or "",
                        *(str(x) for x in (tags.get("aliases") or [])),
                        *(str(x) for x in (tags.get("visual_tags") or [])),
                    ]
                ).lower()
                if q in hay:
                    matched.append(a)
            rows = matched[:25]
        else:
            all_rows.sort(key=lambda a: -len(a.episode_ids or {}))
            rows = all_rows[:25]

        return [
            {
                "asset_id": a.id,
                "name": a.name,
                "type": a.type,
                "aliases": (a.tags or {}).get("aliases", []),
                "description": (a.description or "")[:320],
                "visual_tags": (a.tags or {}).get("visual_tags", []),
            }
            for a in rows
        ]

    async def _tool_asset_references(self, asset_id: str) -> dict:
        async with self._db_lock:
            rows = (await asset_service.list_asset_images(self.db, asset_id))[:20]
        return {
            "asset_id": asset_id,
            "references": [{"image_id": r.id, "kind": r.kind, "object_key": r.image_path} for r in rows],
        }

    async def _tool_search_memories(self, query: str) -> list[dict]:
        async with self._db_lock:
            results = await memory_service.search_rag(
                self.db,
                self.episode.project_id,
                query,
                top_k=5,
                max_episode_number=self.episode.number,
            )
        return [
            {
                "episode_number": r["payload"].get("episode_number"),
                "type": r["payload"].get("type"),
                "content": str(r["payload"].get("content", ""))[:500],
            }
            for r in results
        ]

    async def _tool_open_pits(self) -> list[dict]:
        async with self._db_lock:
            rows = (
                (
                    await self.db.execute(
                        select(Pit).where(Pit.project_id == self.episode.project_id, Pit.status == "open").limit(30)
                    )
                )
                .scalars()
                .all()
            )
        return [{"description": p.description or p.title, "trigger_hint": p.trigger_hint} for p in rows]

    async def _load_reference_assets(self, effective_ids: list[str]) -> tuple[list[Asset], dict[str, list[AssetImage]]]:
        if not effective_ids:
            return [], {}

        async with self._db_lock:
            rows = (
                await self.db.execute(
                    select(Asset).where(
                        Asset.project_id == self.episode.project_id,
                        Asset.id.in_(effective_ids),
                    )
                )
            ).scalars().all()
            by_id = {asset.id: asset for asset in rows}
            assets = [by_id[asset_id] for asset_id in effective_ids if asset_id in by_id]
            if not assets:
                return [], {}
            images_stmt = AssetImage.active().where(AssetImage.asset_id.in_(by_id))
            images = (await self.db.execute(images_stmt)).scalars().all()

        by_asset: dict[str, list[AssetImage]] = {}
        for image in images:
            by_asset.setdefault(image.asset_id, []).append(image)
        return assets, by_asset

    async def _reference_context(
        self, panel_id: str, reference_asset_ids: list[str] | None,
    ) -> tuple[list[str], list[tuple[bytes, str]], dict, list[str], list[str]]:
        effective_ids = list(dict.fromkeys(
            ([self.style_asset_id] if self.style_asset_id else []) + list(reference_asset_ids or [])
        ))

        reference_images: list[tuple[bytes, str]] = []
        image_labels: list[str] = []
        context: dict = {
            "episode_number": self.episode.number,
            "panel_id": panel_id,
            "characters": [],
            "locations": [],
            "items": [],
            "art_style": self.art_style,
            "style_tags": [],
            "reference_image_ids": [],
        }
        ref_names: list[str] = []
        included_ids: list[str] = []

        assets, asset_images_map = await self._load_reference_assets(effective_ids)

        for asset in assets:
            if asset.type == "style" and self.style_pinned and asset.id != self.style_asset_id:
                continue
            included_ids.append(asset.id)
            if asset.type != "style":
                ref_names.append(asset.name)
            if asset.type == "character":
                context["characters"].append({"name": asset.name, "appearance": (asset.description or "")[:240]})
            elif asset.type == "location":
                context["locations"].append({"name": asset.name, "description": (asset.description or "")[:200]})
            elif asset.type in ("item", "outfit"):
                context["items"].append({"name": asset.name, "description": (asset.description or "")[:200]})
            elif asset.type == "style":
                context["style_tags"].extend((asset.tags or {}).get("visual_tags", []))

            images = list(asset_images_map.get(asset.id, []))
            images.sort(key=asset_service.asset_image_priority)
            has_manual_primary = images and (images[0].meta or {}).get("manual_primary")
            max_per_asset = 1 if asset.type == "style" or has_manual_primary else 2
            for img in images[:max_per_asset]:
                if len(reference_images) >= MAX_REFERENCES_PER_PANEL:
                    break
                data = storage_service.get_object_bytes(settings.MINIO_BUCKET, img.image_path)
                if not data and (img.meta or {}).get("manual_primary"):
                    raise ValueError(f"无法读取 {asset.name} 的主参考图，请重新上传")
                if data:
                    lower_p = img.image_path.lower()
                    mime = (img.meta or {}).get("source_mime_type") or (
                        "image/png"
                        if lower_p.endswith(".png")
                        else ("image/webp" if lower_p.endswith(".webp") else "image/jpeg")
                    )
                    reference_images.append((data, mime))
                    context["reference_image_ids"].append(img.id)
                    label = f"{asset.type} {asset.name}"
                    if asset.type == "style":
                        label += ". " + style_reference_note(1, len(image_labels), follow_manga=True)
                    elif asset.type == "character":
                        label += ": match the face proportions, fringe silhouette and distinguishing hair details"
                    image_labels.append(label)

        return included_ids, reference_images, context, ref_names, image_labels

    async def _generate_panel(
        self,
        panel_id: str,
        prompt: str,
        negative_prompt: str | None = None,
        reference_asset_ids: list[str] | None = None,
        mechanical: bool = False,
        keep_history: bool = False,
    ) -> bool:
        if not prompt.strip() or not panel_id:
            return False

        effective_ids, reference_images, context, ref_names, image_labels = await self._reference_context(
            panel_id, reference_asset_ids,
        )
        context["reference_labels"] = image_labels
        context["require_reference_images"] = self.style_pinned
        if image_labels:
            prompt += "\n" + "; ".join(f"Image {i}: {label}" for i, label in enumerate(image_labels, 1))
        neg = negative_prompt or DEFAULT_PANEL_NEGATIVE
        target_size = self.panel_sizes.get(panel_id, self.size)

        from app.core.telemetry import usage_context

        async with self._render_sem:
            with usage_context(
                project_id=self.episode.project_id,
                episode_id=self.episode.id,
                generation_run_id=self.run_id,
                operation="image_generate",
                panel_id=panel_id,
            ):
                result = await self.backend.generate(
                    prompt=prompt,
                    negative_prompt=neg,
                    size=target_size,
                    reference_images=reference_images or None,
                    context=context,
                    model=self.image_model or None,
                )
            object_key = storage_service.generate_object_key(f"generated/{self.episode.id}", f"{panel_id}.png")
            storage_service.upload_file(settings.MINIO_BUCKET, object_key, result.image_data, content_type="image/png")

        async with self._db_lock:
            gen_image = await generation_service.save_generated_image(
                self.db,
                generation_run_id=self.run_id,
                episode_id=self.episode.id,
                panel_id=panel_id,
                image_path=object_key,
                meta={
                    **result.meta,
                    "prompt": prompt,
                    "negative_prompt": neg,
                    "seed": result.seed,
                    "reference_assets": ref_names,
                    "reference_asset_ids": effective_ids,
                    "reference_image_ids": context["reference_image_ids"],
                    "rendered_by": "fallback" if mechanical else "agent",
                },
                keep_history=keep_history,
            )
            self.last_generated_image = gen_image
            self.rendered[panel_id] = object_key
        return True

    def _mechanical_prompt(self, panel: dict) -> str:
        parts = [panel.get("prompt", "") or panel.get("scene", "")]
        if panel.get("camera"):
            parts.append(f"{panel['camera']} shot")
        if panel.get("location"):
            parts.append(f"setting: {panel['location']}")
        for c in panel.get("characters", []):
            desc = ", ".join(x for x in (c.get("outfit"), c.get("emotion"), c.get("posture")) if x)
            parts.append(f"{c.get('name', '')} ({desc})" if desc else c.get("name", ""))
        for it in panel.get("items", []) or []:
            parts.append(f"key prop: {it}")
        if self.art_style:
            parts.append(self.art_style)
        return ", ".join(p for p in parts if p)

    async def _project_assets(self) -> list[Asset]:
        statement = select(Asset).where(Asset.project_id == self.episode.project_id).order_by(Asset.id)
        return list((await self.db.execute(statement)).scalars().all())

    @staticmethod
    def _matched_asset_ids(panel: dict, assets: list[Asset]) -> list[str]:
        from app.services.generation_service import _asset_matches_name

        probe_names = [
            str(character[key])
            for character in panel.get("characters", [])
            for key in ("name", "outfit")
            if character.get(key)
        ]
        if panel.get("location"):
            probe_names.append(str(panel["location"]))
        probe_names.extend(str(item) for item in (panel.get("items") or []) if item)
        return [
            asset.id
            for asset in assets
            if asset.type == "style" or any(_asset_matches_name(asset, name) for name in probe_names)
        ]

    async def _auto_assets(self, panel: dict) -> list[str]:
        return self._matched_asset_ids(panel, await self._project_assets())


async def run_render_agent(
    db: AsyncSession,
    episode: Episode,
    storyboard: dict,
    run_id: str,
    image_backend_name: str | None,
    image_model: str | None,
    image_size: str,
) -> dict:
    if episode.source == "novel" and storyboard and not image_backend_name:
        image_backend_name = (storyboard.get("novel_visual_profile") or {}).get("image_backend") or None
    agent = RenderAgent(db, episode, run_id, image_backend_name, image_model, image_size)
    result = await agent.run(storyboard)
    return {**result, "page_image_requests": agent.page_image_requests}


async def render_single_panel(
    db: AsyncSession,
    episode: Episode,
    storyboard: dict | None,
    run_id: str,
    panel_id: str,
    prompt: str | None = None,
    negative_prompt: str | None = None,
    reference_asset_ids: list[str] | None = None,
    image_backend_name: str | None = None,
    image_model: str | None = None,
    image_size: str = "1024x1024",
) -> GeneratedImage | None:
    """Re-render a single panel synchronously while keeping prior candidate versions."""
    if episode.source == "novel" and storyboard and not image_backend_name:
        image_backend_name = (storyboard.get("novel_visual_profile") or {}).get("image_backend") or None
    agent = RenderAgent(db, episode, run_id, image_backend_name, image_model, image_size)
    panel_dict: dict | None = None
    if storyboard:
        agent._compute_panel_sizes(storyboard)
        for page in storyboard.get("pages", []):
            for p in page.get("panels", []):
                if str(p.get("panel_id", "")) == panel_id:
                    panel_dict = p
                    break
            if panel_dict:
                break

    if episode.source == "novel" and storyboard and panel_dict and "novel_visual_profile" in storyboard:
        from app.services.novel_render import render_novel_panels

        panel = {**panel_dict}
        if prompt:
            panel["prompt"] = prompt
        if negative_prompt is not None:
            panel["negative_prompt"] = negative_prompt
        if reference_asset_ids is not None:
            # The editor can explicitly select an asset which the original plan did not lock.
            requested = list(dict.fromkeys(reference_asset_ids))
            from app.services.continuation_art import episode_continuation_art

            continuation = await episode_continuation_art(db, episode)
            catalog = {a["id"]: a for a in storyboard["novel_assets"]}
            if continuation:
                for asset in continuation.catalog([{"id": asset_id} for asset_id in requested]):
                    catalog[asset["id"]] = asset
            else:
                rows = (await db.scalars(select(Asset).where(
                    Asset.project_id == episode.project_id, Asset.id.in_(requested),
                ))).all()
                if len(rows) != len(requested):
                    raise ValueError("参考资产不存在或不属于本项目")
                for asset in rows:
                    entry = catalog.get(asset.id, {"id": asset.id, "name": asset.name, "type": asset.type,
                                                   "description": asset.description or ""})
                    catalog[asset.id] = {**entry, "locked": True}
            storyboard = {**storyboard, "novel_assets": list(catalog.values())}
            panel["novel_asset_ids"] = requested
            previous = {ref["asset_id"]: ref for ref in panel.get("novel_reference_assets") or []}
            panel["novel_reference_assets"] = [
                previous.get(asset_id, {"asset_id": asset_id}) for asset_id in requested
            ]
        await render_novel_panels(agent, storyboard, [panel], keep_history=True)
        return agent.last_generated_image
    if getattr(episode, "continuation_plan_id", None):
        raise ValueError("续画分镜中找不到此分格")

    await agent._load_style_context()
    final_prompt = (prompt or "").strip()
    if not final_prompt and panel_dict:
        final_prompt = agent._mechanical_prompt(panel_dict)
    if not final_prompt:
        final_prompt = f"manga panel {panel_id}, black and white ink lineart"

    ref_ids = reference_asset_ids
    if ref_ids is None and panel_dict:
        ref_ids = await agent._auto_assets(panel_dict)

    ok = await agent._generate_panel(
        panel_id=panel_id,
        prompt=final_prompt,
        negative_prompt=negative_prompt,
        reference_asset_ids=ref_ids,
        mechanical=False,
        keep_history=True,
    )
    return agent.last_generated_image if ok else None
