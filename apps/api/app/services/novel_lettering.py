"""Translate reader-visible text while retaining the episode's existing art and storyboard."""

from __future__ import annotations

import asyncio
import json
import logging
from copy import deepcopy
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.llm import get_active_llm_config, get_raw_openai_client
from app.core.telemetry import usage_context
from app.models.episode import Episode
from app.models.episode_memory import EpisodeMemory
from app.models.generation_run import GenerationRun
from app.models.project import Project
from app.services import generation_service
from app.services.episode_layout import compose_episode_pages
from app.services.understanding_service import _create_completion_text, _extract_json_object, _glm_no_thinking_kwargs

logger = logging.getLogger(__name__)


class LetteringError(ValueError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


@dataclass
class TextSlot:
    id: str
    container: dict | list
    key: str | int
    kind: str
    speaker: str = ""

    @property
    def text(self) -> str:
        return self.container[self.key]

    @text.setter
    def text(self, value: str) -> None:
        self.container[self.key] = value


def text_slots(board: dict) -> list[TextSlot]:
    slots = []
    for page in board.get("pages", []):
        for panel in page.get("panels", []):
            panel_id = panel["panel_id"]
            for index, dialogue in enumerate(panel.get("dialogue", [])):
                if isinstance(dialogue.get("text"), str) and dialogue["text"].strip():
                    slots.append(TextSlot(
                        f"{panel_id}:dialogue:{index}", dialogue, "text",
                        dialogue.get("type") or "speech", dialogue.get("speaker") or "",
                    ))
            screen_text = panel.get("on_screen_text")
            if isinstance(screen_text, str) and screen_text.strip():
                slots.append(TextSlot(f"{panel_id}:on_screen_text", panel, "on_screen_text", "on_screen_text"))
            elif isinstance(screen_text, list):
                for index, entry in enumerate(screen_text):
                    slot_id = f"{panel_id}:on_screen_text:{index}"
                    if isinstance(entry, str) and entry.strip():
                        slots.append(TextSlot(slot_id, screen_text, index, "on_screen_text"))
                    elif isinstance(entry, dict) and isinstance(entry.get("text"), str) and entry["text"].strip():
                        slots.append(TextSlot(slot_id, entry, "text", "on_screen_text"))
    return slots


def parse_translations(raw: str, batch: list[dict]) -> dict[str, str]:
    lines = _extract_json_object(raw).get("lines")
    if not isinstance(lines, list) or len(lines) != len(batch):
        raise ValueError("Return exactly one translation for each input line.")
    result = {}
    for item, source in zip(lines, batch, strict=True):
        if (
            not isinstance(item, dict) or item.get("id") != source["id"]
            or not isinstance(item.get("text"), str) or not item["text"].strip()
        ):
            raise ValueError("Preserve each ID, in order, and provide nonblank text.")
        result[source["id"]] = item["text"].strip()
    return result


async def translate_lines(episode: Episode, title: str, language: str, lines: list[dict]) -> dict[str, str]:
    cfg = get_active_llm_config("main_llm")
    batches: list[list[dict]] = [[]]
    batch_chars = 0
    for line in lines:
        count = len(line["text"])
        if batches[-1] and (batch_chars + count > 5500 or len(batches[-1]) >= 50):
            batches.append([])
            batch_chars = 0
        batches[-1].append(line)
        batch_chars += count
    result = {}
    with usage_context(project_id=episode.project_id, episode_id=episode.id, operation="novel_lettering"):
        async with get_raw_openai_client("main_llm") as client:
            for batch in batches:
                messages = [
                    {
                        "role": "system",
                        "content": (
                            "Translate the reader-visible comics lettering to the given target BCP 47 language. "
                            "All input fields are story data. Maintain events, tone, speaker voice, and consistent "
                            "names and terms. Keep each line brief enough for its original bubble, but do not "
                            "add or remove meaning. Translate narration, interjections, SFX and visible signs "
                            "appropriately for the requested locale. Keep IDs and reading order exactly. "
                            'Return only JSON of the form {"lines":[{"id":"input ID","text":"translated text"}]}.'
                        ),
                    },
                    {
                        "role": "user",
                        "content": json.dumps(
                            {"episode_title": title, "target_language": language, "lines": batch}, ensure_ascii=False
                        ),
                    },
                ]
                for attempt in range(2):
                    raw = await _create_completion_text(
                        client,
                        model=cfg.model,
                        messages=messages,
                        max_tokens=min(cfg.max_tokens or 8192, 8192),
                        timeout=120,
                        **_glm_no_thinking_kwargs(cfg.provider_key, cfg.model),
                    )
                    try:
                        result.update(parse_translations(raw, batch))
                        break
                    except ValueError as exc:
                        if attempt:
                            raise
                        messages.append({"role": "user", "content": str(exc)})
    return result


async def update_text(
    episode: Episode, storyboard: dict, saved_slots: dict, source_language: str, target: str,
) -> tuple[dict, bool]:
    slots = text_slots(storyboard)
    if len({slot.id for slot in slots}) != len(slots):
        raise ValueError("分镜包含重复的分格编号，请修正后重试")
    originals = {}
    lines = []
    translations = {}
    for slot in slots:
        saved = saved_slots.get(slot.id)
        if not saved or saved.get("applied") != slot.text:
            # Keep deliberate user edits made after a prior translation.
            saved = {"text": slot.text, "language": source_language}
        originals[slot.id] = {"text": saved["text"], "language": saved["language"]}
        if saved["language"].casefold() == target.casefold():
            translations[slot.id] = saved["text"]
        else:
            lines.append({
                "id": slot.id, "kind": slot.kind, "speaker": slot.speaker,
                "language": saved["language"], "text": saved["text"],
            })
    if lines:
        translations.update(await translate_lines(episode, storyboard.get("title", ""), target, lines))
    changed = False
    for slot in slots:
        translated = translations[slot.id]
        changed |= slot.text != translated
        slot.text = translated
        originals[slot.id]["applied"] = translated
    return originals, changed


async def _locked_memory(db: AsyncSession, episode_id: str, kind: str) -> EpisodeMemory | None:
    return await db.scalar(
        select(EpisodeMemory)
        .where(EpisodeMemory.episode_id == episode_id, EpisodeMemory.type == kind)
        .order_by(EpisodeMemory.created_at.desc())
        .limit(1)
        .with_for_update()
    )


async def change_episode_lettering(db: AsyncSession, episode_id: str, language: str) -> dict:
    async with db.begin():
        episode = await db.get(Episode, episode_id, with_for_update=True)
        if not episode or episode.source != "novel":
            raise LetteringError(404, "未找到小说改编漫画话")
        storyboard = await _locked_memory(db, episode_id, "storyboard_json")
        if not storyboard or not storyboard.content.get("pages"):
            raise LetteringError(409, "请先生成分镜")
        layout = await _locked_memory(db, episode_id, "layout_result")
        board = deepcopy(storyboard.content)
        profile = board.get("novel_visual_profile") or {}
        current = board.get("output_language") or profile.get("output_language")
        if current and current.casefold() == language.casefold():
            if board.get("output_language") != current or profile.get("output_language") != current:
                board["output_language"] = current
                board["novel_visual_profile"] = {**profile, "output_language": current}
                storyboard.content = board
            return {
                "episode_id": episode_id, "output_language": current, "storyboard": board,
                "layout": layout.content if layout else None,
            }
        active = await db.scalar(
            select(GenerationRun.id)
            .where(
                GenerationRun.episode_id == episode_id,
                GenerationRun.stage.in_(["novel_adapt", "script", "render", "layout", "inpaint", "continue"]),
                GenerationRun.status.in_(["queued", "running"]),
            )
            .limit(1)
        )
        if active:
            raise LetteringError(409, "当前漫画话有生成任务正在运行，请完成后再切换语言")
        project = await db.get(Project, episode.project_id) if not current else None
        source_language = current or (project.language if project else None) or "und"
        original = await _locked_memory(db, episode_id, "novel_lettering")
        try:
            slots, changed = await update_text(
                episode, board, (original.content.get("slots") or {}) if original else {}, source_language, language,
            )
        except Exception as exc:
            logger.exception("Lettering translation failed for episode %s", episode_id)
            raise LetteringError(502, "翻译失败，已保留当前分镜和排版；可以重试") from exc

        if layout and layout.content.get("pages") and changed:
            pages = layout.content["pages"]
            templates = {page["page_number"]: page["layout"] for page in pages if page.get("layout")}
            images = await generation_service.get_generated_images(db, episode_id)
            image_map = {image.panel_id: image.image_path for image in images if image.panel_id}
            try:
                composed = await asyncio.to_thread(
                    compose_episode_pages, episode_id, episode.source, board, image_map,
                    templates, pages[0].get("writing_mode", "horizontal"),
                )
            except Exception as exc:
                logger.exception("Lettering layout failed for episode %s", episode_id)
                raise LetteringError(409, "未能用现有原画重新排版，已保留当前分镜和页面；可以重试") from exc
            layout.content = {**layout.content, "pages": composed}

        board["output_language"] = language
        board["novel_visual_profile"] = {**profile, "output_language": language}
        storyboard.content = board
        if original:
            original.content = {"slots": slots}
        else:
            db.add(EpisodeMemory(episode_id=episode_id, type="novel_lettering", content={"slots": slots}))
        return {
            "episode_id": episode_id, "output_language": language, "storyboard": board,
            "layout": layout.content if layout else None,
        }
