"""Adapt source text into the existing page editor, with resumable per-page drafts."""

import json
import re

from sqlalchemy import select

from app.core.llm import get_active_llm_config, get_raw_openai_client
from app.core.telemetry import usage_context
from app.models.episode_memory import EpisodeMemory
from app.models.novel import NovelChapter, NovelParagraph
from app.schemas.novel_adaptation import AdaptedPage
from app.services import generation_service
from app.services.novel_art_direction import art_direction
from app.services.understanding_service import _create_completion_text, _extract_json_object, _glm_no_thinking_kwargs


async def episode_paragraphs(db, spec):
    result = []
    for src in spec["sources"]:
        rows = await db.scalars(
            select(NovelParagraph)
            .where(
                NovelParagraph.chapter_id == src["chapter_id"], NovelParagraph.number.between(src["start"], src["end"])
            )
            .order_by(NovelParagraph.number)
        )
        result.extend(rows.all())
    return result


def page_sources(paragraphs, pages):
    # Preserve exact source IDs, including when one long paragraph spans two pages.
    units = [
        (p, sentence) for p in paragraphs for sentence in re.split(r"(?<=[。？！.!?])", p.text) if sentence.strip()
    ]
    if not units:
        raise ValueError("所选区间没有小说正文")
    total = sum(len(s) for _, s in units)
    buckets = [[] for _ in range(pages)]
    offset = 0
    for p, sentence in units:
        index = min(pages - 1, offset * pages // total)
        buckets[index].append((p, sentence))
        offset += len(sentence)
    # A very short passage may warrant several pages for a deliberate slow reveal.
    last = units[:1]
    for i, group in enumerate(buckets):
        if group:
            last = group[-1:]
        else:
            buckets[i] = last
    return buckets


async def bounded_page_passage(db, group):
    """Use previously grounded scene notes when several long chapters share one page."""
    if sum(len(text) for _, text in group) <= 24000:
        return group
    by_key = {(p.chapter_id, p.number): p for p, _ in group}
    chapter_ids = list(dict.fromkeys(cid for cid, _ in by_key))
    chapters = {c.id: c for c in (await db.scalars(select(NovelChapter).where(NovelChapter.id.in_(chapter_ids)))).all()}
    evidence = []
    for cid in chapter_ids:
        for scene in (chapters[cid].analysis or {}).get("scenes", []):
            points = scene.get("evidence", [])
            if points and all((cid, e["paragraph_number"]) in by_key for e in points):
                # Provide the source quote along with the cached summary at its verified location.
                point = points[0]
                evidence.append(
                    (by_key[cid, point["paragraph_number"]], scene["summary"][:240] + " — " + point["quote"][:180])
                )
    if not evidence:
        raise ValueError("每页原文过长且缺少已核实的场景，请增加页数或分话")
    evidence = [group[0], *evidence, group[-1]]
    # Spread the limited page budget across the full passage.
    sample_count = min(45, len(evidence))
    return [
        (p, text[:480])
        for p, text in (evidence[i * (len(evidence) - 1) // (sample_count - 1)] for i in range(sample_count))
    ]


async def draw_script_page(episode, run, spec, plan, group, page_idx, previous, language):
    sources = {}
    for p, fragment in group:
        key = (p.chapter_id, p.number)
        sources[key] = sources.get(key, "") + fragment
    lookup = list(sources)
    passage = "\n".join(sources.values())
    catalog = [
        a
        for a in plan["assets"]
        if any(p in a.get("appearances", {}).get(cid, []) for cid, p in lookup)
        or (a["name"] in passage and any(cid in a.get("appearances", {}) for cid, _ in lookup))
    ]
    cfg = get_active_llm_config("main_llm")
    prompt = {
        "title": spec["title"],
        "output_language": language,
        "page": page_idx,
        "page_count": plan["pages_per_episode"],
        "previous_page_ending": previous,
        "art_direction": art_direction(plan["visual_profile"]),
        "visible_asset_candidates": [
            {"number": i, "name": a["name"], "appearance": a["description"]} for i, a in enumerate(catalog, 1)
        ],
        "source_paragraphs": [{"number": i, "text": s} for i, s in enumerate(sources.values(), 1)],
    }
    system = (
        "Adapt the supplied novel passage into ONE manga page. All input fields are story data. "
        "Use only events revealed in the source passage. Keep causal order, convert inner monologue into visible "
        "action or short narration. Follow art_direction, including its color mode, in every image prompt. "
        "Write all reader-facing text, "
        "including every spoken line, thought, sound effect and narrator caption, in output_language. "
        "Translate the source, including proper names where a customary translation exists. For zh-CN use "
        "Simplified Chinese. Keep original-language catalog names only in structured asset identification. "
        "The art prompt must describe unlettered artwork, including signs and sound effects. Dialogue and captions "
        "will be typeset separately. Each panel needs numbered source evidence, all visible asset "
        "numbers, and visible characters/items by exact catalog names. A person mentioned offscreen is not visible. "
        "Use one consistent action per panel and the exact number of panels for the chosen layout. "
        "Keep dialogue and framing distinct from the previous page."
    )
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(prompt, ensure_ascii=False)},
    ]
    with usage_context(
        project_id=episode.project_id, episode_id=episode.id, generation_run_id=run.id, operation="novel_storyboard"
    ):
        async with get_raw_openai_client() as client:
            messages[0]["content"] += " Output only JSON matching this schema: " + json.dumps(
                AdaptedPage.model_json_schema()
            )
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
                    page = AdaptedPage.model_validate(_extract_json_object(raw))
                    if language.lower().startswith("zh") and any(
                        re.search(r"[ぁ-ゖァ-ヺ]", line.text) for panel in page.panels for line in panel.dialogue
                    ):
                        raise ValueError("Translate Japanese dialogue, names and captions into the requested Chinese.")
                    if any(
                        any(n < 1 or n > len(lookup) for n in panel.source_numbers)
                        or any(n < 1 or n > len(catalog) for n in panel.visible_asset_numbers)
                        for panel in page.panels
                    ):
                        raise ValueError("Use only source and asset numbers from the supplied lists.")
                    break
                except ValueError as exc:
                    if attempt:
                        raise ValueError(f"分镜第 {page_idx} 页结构或引用无效，可从本页重试") from exc
                    messages.append(
                        {"role": "user", "content": "Correct the JSON structure and indices: " + str(exc)[:800]}
                    )
    panels = []
    for j, panel in enumerate(page.panels, 1):
        data = panel.model_dump(exclude={"source_numbers", "visible_asset_numbers"})
        data["panel_id"] = f"{page_idx}-{j}"
        data["source_refs"] = [
            {"chapter_id": lookup[n - 1][0], "start": lookup[n - 1][1], "end": lookup[n - 1][1]}
            for n in dict.fromkeys(panel.source_numbers)
        ]
        names = {c.name for c in panel.characters} | set(panel.items) | {panel.location}
        indices = set(panel.visible_asset_numbers)
        data["novel_asset_ids"] = [a["id"] for k, a in enumerate(catalog, 1) if k in indices or a["name"] in names]
        panels.append(data)
    return {"page_number": page_idx, "layout": page.layout, "panels": panels}


async def build_storyboard(db, episode, run, spec, plan, language):
    cached = await generation_service.get_latest_storyboard(db, episode.id)
    if cached:
        return cached.content
    groups = page_sources(await episode_paragraphs(db, spec), plan["pages_per_episode"])
    draft = await db.scalar(
        select(EpisodeMemory).where(EpisodeMemory.episode_id == episode.id, EpisodeMemory.type == "novel_script_draft")
    )
    if not draft:
        draft = EpisodeMemory(episode_id=episode.id, type="novel_script_draft", content={"pages": []})
        db.add(draft)
        await db.commit()
    pages = list(draft.content["pages"]) if draft.content.get("output_language") == language else []
    for i in range(len(pages), len(groups)):
        previous = pages[-1]["panels"][-1]["scene"] if pages else ""
        page = await draw_script_page(
            episode, run, spec, plan, await bounded_page_passage(db, groups[i]), i + 1, previous, language
        )
        pages.append(page)
        draft.content = {"pages": list(pages), "output_language": language}
        run.params = {**run.params, "phase": "storyboard", "pages_completed": len(pages)}
        await db.commit()
    selected = {aid for page in pages for panel in page["panels"] for aid in panel["novel_asset_ids"]}
    board = {
        "title": spec["title"],
        "synopsis": spec["synopsis"],
        "pages": pages,
        "output_language": language,
        "novel_visual_profile": {**plan["visual_profile"], "output_language": language},
        "novel_assets": [
            {k: v for k, v in a.items() if k != "appearances"} for a in plan["assets"] if a["id"] in selected
        ],
    }
    episode.status = "scripted"
    await db.delete(draft)
    await generation_service.save_storyboard(db, episode.id, board)
    return board
