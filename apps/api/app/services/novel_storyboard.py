"""Adapt source text into the existing page editor, with resumable per-page drafts."""

import json
import re

from pydantic import ValidationError
from sqlalchemy import select

from app.core.llm import get_active_llm_config, get_raw_openai_client
from app.core.telemetry import usage_context
from app.models.episode_memory import EpisodeMemory
from app.models.novel import NovelChapter, NovelParagraph, NovelVolume
from app.schemas.novel_adaptation import AdaptedPage
from app.services import generation_service
from app.services.continuation_art import first_planned_episode
from app.services.novel_adaptation import fingerprint
from app.services.novel_art_direction import art_direction
from app.services.novel_pacing import sentence_fragments
from app.services.understanding_service import _create_completion_text, _extract_json_object, _glm_no_thinking_kwargs


async def episode_paragraphs(db, spec, *, series_id=None):
    result = []
    for src in spec["sources"]:
        query = (
            select(NovelParagraph)
            .where(
                NovelParagraph.chapter_id == src["chapter_id"], NovelParagraph.number.between(src["start"], src["end"])
            )
            .order_by(NovelParagraph.number)
        )
        if series_id:
            query = query.join(NovelChapter).join(NovelVolume).where(NovelVolume.series_id == series_id)
        rows = (await db.scalars(query)).all()
        if series_id and [row.number for row in rows] != list(range(src["start"], src["end"] + 1)):
            raise ValueError("续画原文已变更或不属于所绑定的原著")
        result.extend(rows)
    return result


def page_sources(paragraphs, pages, scene_ends=()):
    """Cut once at each boundary, preferring a nearby scene or paragraph ending."""
    units = []
    paragraph_ends = set()
    scene_cuts = set()
    for p in paragraphs:
        # Keep terminal quotes with their sentence and decimal numbers intact.
        units.extend((p, fragment) for fragment in sentence_fragments(p.text))
        paragraph_ends.add(len(units))
        if (p.chapter_id, p.number) in scene_ends:
            scene_cuts.add(len(units))
    if not units:
        raise ValueError("所选区间没有小说正文")
    pages = min(pages, len(units))
    cumulative = [0]
    for _, text in units:
        cumulative.append(cumulative[-1] + len(text))
    target = cumulative[-1] / pages
    cuts = [0]
    for i in range(1, pages):
        def cut_cost(index):
            penalty = 0 if index in scene_cuts else 0.15 if index in paragraph_ends else 0.35
            return abs(cumulative[index] - i * target) + penalty * target

        cuts.append(min(range(cuts[-1] + 1, len(units) - (pages - i) + 1), key=cut_cost))
    cuts.append(len(units))
    return [units[start:end] for start, end in zip(cuts, cuts[1:])]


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


def page_asset_catalog(assets, sources, passage, previous_ids):
    page_ranges = {}
    for chapter, number in sources:
        first, last = page_ranges.get(chapter, (number, number))
        page_ranges[chapter] = (min(first, number), max(last, number))
    direct = []
    continuity = []
    for asset in assets:
        positions = {
            chapter: numbers for chapter, numbers in asset.get("appearances", {}).items()
            if chapter in page_ranges and numbers
        }
        if not positions:
            continue
        if any(name in passage for name in [asset["name"], *asset.get("aliases", [])]) or any(
            (chapter, number) in sources for chapter, numbers in positions.items() for number in numbers
        ):
            direct.append(asset)
        elif asset["type"] == "character":
            distance = min(
                max(page_ranges[chapter][0] - number, number - page_ranges[chapter][1], 0)
                for chapter, numbers in positions.items() for number in numbers
            )
            carried = asset["id"] in previous_ids
            if carried or distance <= 12:
                continuity.append((not carried, distance, asset["id"], asset))
    return direct, [asset for _, _, _, asset in sorted(continuity)[:12]]


def resolve_panel_character(name, candidates):
    name = name.strip().casefold()
    exact = [asset for asset in candidates if asset["name"].strip().casefold() == name]
    if exact:
        return exact[0]["id"] if len(exact) == 1 else None
    aliases = [a for a in candidates if any(name == alias.casefold() for alias in a.get("aliases", []))]
    if aliases:
        return aliases[0]["id"] if len(aliases) == 1 else None
    # The prose can shorten a surname-plus-given-name to its given name.
    matches = []
    for asset in candidates:
        full = asset["name"].strip().casefold()
        if name and (
            name in full.split()
            or (len(name) >= 2 and re.fullmatch(r"[\u3040-\u30ff\u3400-\u9fff]+", name) and full.endswith(name))
        ):
            matches.append(asset["id"])
    return matches[0] if len(matches) == 1 else None


def panel_asset_ids(panel, catalog):
    characters = [asset for asset in catalog if asset["type"] == "character"]
    resolved = [resolve_panel_character(character.name, characters) for character in panel.characters]
    named_characters = set(resolved) - {None}
    complete_cast = bool(resolved) and None not in resolved
    named_objects = set(panel.items) | {panel.location}
    indices = set(panel.visible_asset_numbers)
    selected = []
    for number, asset in enumerate(catalog, 1):
        listed = number in indices
        if asset["type"] == "character":
            visible = asset["id"] in named_characters or (listed and not complete_cast)
        else:
            visible = listed or asset["name"] in named_objects
        if visible:
            selected.append(asset["id"])
    return selected


def assign_dialogue_cues(lines, visible_ids, characters, direction):
    """Resolve cues on newly scripted panels, before any manual bubble placement."""
    for line in lines:
        if line["type"] == "speech" and line["speaker"]:
            speaker_id = resolve_panel_character(line["speaker"], characters)
            if speaker_id and speaker_id not in visible_ids:
                line["type"] = "offscreen"
    if len(lines) == 2:
        first, second = lines
        for row in ("top", "bottom"):
            leading = f"{row}-right" if direction == "rtl" else f"{row}-left"
            trailing = f"{row}-left" if direction == "rtl" else f"{row}-right"
            if first["speaker_position"] == trailing and second["speaker_position"] == leading:
                first["speaker_position"], second["speaker_position"] = leading, trailing


async def draw_script_page(episode, run, spec, plan, group, page_idx, previous, language, *, db=None):
    sources = {}
    for p, fragment in group:
        key = (p.chapter_id, p.number)
        sources[key] = sources.get(key, "") + fragment
    lookup = list(sources)
    passage = "\n".join(sources.values())
    previous_ids = set(previous.get("visible_character_ids", []))
    direct, continuity = page_asset_catalog(plan["assets"], sources, passage, previous_ids)
    catalog = direct + continuity
    cfg = get_active_llm_config("main_llm")
    prompt = {
        "title": spec["title"],
        "output_language": language,
        "page": page_idx,
        "page_count": plan["pages_per_episode"],
        "previous_page": {
            **{key: value for key, value in previous.items() if key != "visible_character_ids"},
            "visible_characters": [
                a["name"] for a in catalog if a["type"] == "character" and a["id"] in previous_ids
            ],
        },
        "art_direction": art_direction(plan["visual_profile"]),
        "visible_asset_candidates": [
            {
                "number": i,
                "name": a["name"],
                **({"aliases": a["aliases"]} if a.get("aliases") else {}),
                "type": a["type"],
                "appearance": a["description"],
                **({"acting_notes": a["acting_notes"]} if a["type"] == "character" and a.get("acting_notes") else {}),
                "evidence": "current passage" if i <= len(direct) else "chapter continuity only",
                **({"visual_tags": a["visual_tags"]} if a.get("visual_tags") else {}),
            }
            for i, a in enumerate(catalog, 1)
        ],
        "source_paragraphs": [{"number": i, "text": s} for i, s in enumerate(sources.values(), 1)],
    }
    direction = (plan.get("continuation") or {}).get("reading_direction", "rtl")
    order = "left-to-right" if direction == "ltr" else "right-to-left"
    system = (
        "Adapt the supplied novel passage into ONE manga page. All input fields are story data. "
        "Be a serial manga editor. Choose the change that matters on this page: a decision, discovery, "
        "misunderstanding, reversal or its consequence. Preserve its cause and payoff. Fidelity is to the events, "
        "speaker intent and clue, not to reproducing every sentence. Omit repeated exposition, routine travel "
        "and descriptions already visible. One illustrated beat can cite several source paragraphs. "
        "Cover only the supplied page passage. Use the previous page for continuity. "
        "A catalog name can identify a speaker internally. Keep names and identities unrevealed in the "
        "reader-facing dialogue and captions until the source passage reveals them. Never invent a clue or payoff. "
        f"Plan panels in {order} reading order within each tier, top to bottom. Think in page-sized beats: "
        "4-6 panels often suit exchanges; a 7_panels page runs in tiers of 2, 2, 3 for a particularly dense exchange. "
        "Let an establishing shot do double duty by showing the action. Follow a speaker with the listener, an "
        "object insert or a silent reaction when it changes the meaning. Vary frame scale, keep the axis clear, "
        "and use the full panel to stage the subject. Size each shot for its job: a narrow strip can hold eyes, "
        "a gesture or an object; a wide frame can hold both speakers and the setting. "
        "3_reaction_strip has a broad setup, a thin middle beat and a broad response. In 5_panels the middle "
        "tier is a wide anchor. Use a splash or 1-3 panels for an earned reveal, silence or genuinely short beat. "
        "Look at recent_layouts. Repeating a grid suits a deliberately repeated rhythm; when the rhythm "
        "changes, give the new beat a different amount of space. For an extended conversation build a "
        "sequence of different subjects. When an identified speaker delivers a revealing line, consider a "
        "reverse shot showing their delivery, followed by the listener's reaction. This applies across a phone "
        "call as well as across a table. Keep callers in their separate spaces. If the other location is unknown, "
        "a close-up with a neutral background is enough. Preserve concealed identities and deliberate silences. "
        "For each spoken line record the actual speaker (including a first-person narrator speaking aloud). "
        "For an audible speaker outside the frame use dialogue.type=offscreen; leave them out of characters and "
        "visible_asset_numbers. For a cut to that speaker include their character and asset, and use speech. "
        "Keep the receiver or phone consistent across the call. "
        "Avoid giving routine movement half a page or inventing extra action to hit a panel count. "
        "Let a final image, discovery or change of expression carry a page turn where the material supports it. "
        "Leave dialogue empty when the image speaks. Preserve distinctive spoken lines and subtext, condensing "
        "repetitions to fit a small bubble. Use captions only for essential information the reader cannot see "
        "(such as a time jump). If the source says someone slumped in a chair, draw the slump; don't caption it. "
        "On an exposition-heavy page, choose the one or two facts the next scene actually depends on. "
        "Drop lists of places, statistics and backstory unless a specific item pays off here. Aim for zero to "
        "two short narrator boxes over the whole page. Spoken exchanges can carry more lines. "
        f"Place dialogue balloons in conversational order, {order} within a row. Keep them "
        "clear of faces and evidence; reserve only the space needed for the actual lines. "
        "Stage every shot according to art_direction. The renderer appends the book's art direction and palette "
        "to each panel. Omit medium, palette and style keywords from individual drawing prompts. "
        "Use the panel prompt for the action, eyeline, framing and what to emphasize. Acting notes are "
        "possible reactions. Use one when supported by this moment. Let a change around the eyes, a "
        "closed mouth or a shift of grip carry a quiet beat; save the strongest expression for the turn. "
        "Use a blush, sweat mark or popping vein on the specific beat where it adds information; repeated "
        "signs across a page should reflect an explicit progression in the passage. "
        "Write the scene descriptions and mood in output_language so the editor can review them. "
        "Use English for the unlettered drawing prompt. Write all reader-facing text, "
        "including every spoken line, thought, sound effect and narrator caption, in output_language. "
        "Translate the source, including proper names where a customary translation exists. For zh-CN use "
        "Simplified Chinese. Keep original-language catalog names only in structured asset identification. "
        "The art prompt must describe unlettered artwork, including signs and sound effects. Dialogue and captions "
        "will be typeset separately. Each panel needs numbered source evidence, all visible asset "
        "numbers, and visible characters/items by exact catalog names. Use the matching number and canonical "
        "characters[].name even when the prose shortens a name or uses a pronoun. Continuity candidates only help "
        "identify who is actually visible. If no candidate matches the visible person, omit the character number. "
        "A close-up of a person's eyes still shows that person. Dialogue can come from someone outside the frame. "
        "Use one consistent action per panel and the exact number of panels for the chosen layout. "
        "Keep dialogue and framing distinct from the previous page."
    )
    if continuation := plan.get("continuation"):
        system += (
            " Adapt only the supplied novel paragraphs. Choose the framing for their events and follow changes in "
            "time or place. Carry clothing or a held prop across a continuous action when relevant. "
            "Never dramatize the manga handoff evidence or repeat an "
            "action completed before the handoff. It may explain only the already established state. "
            "Do not infer reader knowledge or future events from a name, design note, or reference."
        )
        if page_idx == 1 and first_planned_episode(plan, spec):
            prompt["manga_handoff"] = {
                "established_state": continuation.get("evidence", ""),
                "first_unadapted_action": continuation.get("first_action", ""),
            }
            if adopted := continuation.get("adopted_ending"):
                prompt["manga_handoff"]["adopted_parent_ending"] = adopted
                system += (
                    " The adopted parent ending is the most recent visible state. Use it for continuity; "
                    "keep its events and dialogue out of the new page."
                )
            system += (
                " Use the optional first_unadapted_action only to locate the start within the passage. "
                "Follow the passage if the hint is absent or conflicts with it. In a paragraph "
                "containing both old and new actions, omit the already drawn portion."
            )
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(prompt, ensure_ascii=False)},
    ]
    with usage_context(
        project_id=episode.project_id, episode_id=episode.id, generation_run_id=run.id, operation="novel_storyboard",
        panel_id=f"page-{page_idx}",
    ):
        async with get_raw_openai_client() as client:
            messages[0]["content"] += " Output only JSON matching this schema: " + json.dumps(
                AdaptedPage.model_json_schema()
            )
            first_valid = None
            options = _glm_no_thinking_kwargs(cfg.provider_key, cfg.model)
            if cfg.provider_key != "anthropic":
                options["response_format"] = {"type": "json_object"}
            for attempt in range(3):
                if db is not None:
                    # Keep the shared instructions once. The page-specific messages are fetched on demand.
                    params = run.params or {}
                    requests = params.get("script_requests", {})
                    run.params = {
                        **params, "phase": "storyboard", "pages_completed": page_idx - 1,
                        "page_count": plan["pages_per_episode"],
                        "script_requests": {**requests, str(page_idx): messages[1:]},
                        "script_system": messages[0]["content"],
                    }
                    await db.commit()
                try:
                    raw = await _create_completion_text(
                        client,
                        model=cfg.model,
                        messages=messages,
                        max_tokens=min(cfg.max_tokens or 8192, 8192),
                        timeout=120,
                        **options,
                    )
                except Exception as exc:
                    if "response_format" in options and "response_format" in str(exc).lower() and attempt < 2:
                        options.pop("response_format")
                        continue
                    if first_valid is None:
                        raise
                    page = first_valid
                    break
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
                    captions = sum(line.type == "narration" for panel in page.panels for line in panel.dialogue)
                    if attempt == 0 and captions >= max(4, len(page.panels)):
                        first_valid = page
                        messages.extend([
                            {"role": "assistant", "content": raw},
                            {"role": "user", "content": (
                                f"Editorial pass: this page has {captions} narrator boxes. Keep at most two essential "
                                "facts that cannot be drawn. Cut the rest, including lists and explanations already "
                                "visible. Preserve the causal turn, evidence numbers and spoken lines. Return the "
                                "complete revised page as JSON."
                            )},
                        ])
                        continue
                    break
                except ValueError as exc:
                    if first_valid is not None:
                        page = first_valid
                        break
                    if isinstance(exc, json.JSONDecodeError):
                        reason = f"JSON 语法错误（第 {exc.lineno} 行第 {exc.colno} 列，{exc.msg}）"
                    elif isinstance(exc, ValidationError):
                        issue = exc.errors(include_input=False)[0]
                        reason = f"{'.'.join(map(str, issue['loc'])) or 'page'}: {issue['msg']}"
                    else:
                        reason = str(exc)[:300]
                    if attempt == 2:
                        raise ValueError(f"分镜第 {page_idx} 页未通过校验：{reason}。可从本页重试。") from exc
                    messages = [
                        *messages[:2], {"role": "assistant", "content": raw},
                        {"role": "user", "content": f"Repair the previous page: {reason}. Return the complete JSON "
                         "object. Escape quotes inside strings. Keep source and asset indices within their lists."},
                    ]
    panels = []
    characters = [asset for asset in catalog if asset["type"] == "character"]
    for j, panel in enumerate(page.panels, 1):
        data = panel.model_dump(exclude={"source_numbers", "visible_asset_numbers"})
        data["panel_id"] = f"{page_idx}-{j}"
        data["source_refs"] = [
            {"chapter_id": lookup[n - 1][0], "start": lookup[n - 1][1], "end": lookup[n - 1][1]}
            for n in dict.fromkeys(panel.source_numbers)
        ]
        data["novel_asset_ids"] = panel_asset_ids(panel, catalog)
        assign_dialogue_cues(data["dialogue"], data["novel_asset_ids"], characters, direction)
        panels.append(data)
    return {"page_number": page_idx, "layout": page.layout, "panels": panels}


async def build_storyboard(db, episode, run, spec, plan, language):
    cached = await generation_service.get_latest_storyboard(db, episode.id)
    if cached:
        actual_pages = len(cached.content.get("pages", []))
        run.params = {**run.params, "page_count": actual_pages, "pages_completed": actual_pages}
        return cached.content
    continuation = plan.get("continuation")
    paragraphs = await episode_paragraphs(db, spec, series_id=continuation["series_id"] if continuation else None)
    expected_digest = spec.get("source_digest") if continuation else None
    if expected_digest and fingerprint([p.text for p in paragraphs]) != expected_digest:
        raise ValueError("原著正文已有修订，请重新核对接续位置")
    chapters = await db.scalars(select(NovelChapter).where(NovelChapter.id.in_({p.chapter_id for p in paragraphs})))
    ends = {
        (c.id, max(scene["paragraph_numbers"])) for c in chapters
        for scene in (c.analysis or {}).get("scenes", []) if scene.get("paragraph_numbers")
    }
    groups = page_sources(paragraphs, spec.get("page_count", plan["pages_per_episode"]), ends)
    if "page_count" in spec and len(groups) != spec["page_count"]:
        raise ValueError("当前正文已无法覆盖预览的页数，请重新分话后再生成。")
    if continuation and any(sum(len(text) for _, text in group) > 24000 for group in groups):
        raise ValueError("单页原文过长，请增加页数或分话")
    draft = await db.scalar(
        select(EpisodeMemory).where(EpisodeMemory.episode_id == episode.id, EpisodeMemory.type == "novel_script_draft")
    )
    if not draft:
        draft = EpisodeMemory(episode_id=episode.id, type="novel_script_draft", content={"pages": []})
        db.add(draft)
        await db.commit()
    resume = draft.content.get("output_language") == language and draft.content.get("pacing_version") == 2
    pages = list(draft.content["pages"]) if resume else []
    for i in range(len(pages), len(groups)):
        previous = {}
        if pages:
            last = pages[-1]
            page_chapters = {paragraph.chapter_id for paragraph, _ in groups[i]}
            previous_ids = {
                asset_id for panel in last["panels"]
                if any(ref["chapter_id"] in page_chapters for ref in panel.get("source_refs", []))
                for asset_id in panel.get("novel_asset_ids", [])
            }
            previous = {
                "recent_layouts": [page["layout"] for page in pages[-3:]],
                "layout": last["layout"], "last_scene": last["panels"][-1]["scene"],
                "last_camera": last["panels"][-1].get("camera"), "visible_character_ids": previous_ids,
            }
        page = await draw_script_page(
            episode, run, spec, {**plan, "pages_per_episode": len(groups)},
            groups[i] if continuation else await bounded_page_passage(db, groups[i]),
            i + 1, previous, language, db=db,
        )
        pages.append(page)
        draft.content = {"pages": list(pages), "output_language": language, "pacing_version": 2}
        run.params = {**run.params, "phase": "storyboard", "pages_completed": len(pages), "page_count": len(groups)}
        await db.commit()
    selected = {aid for page in pages for panel in page["panels"] for aid in panel["novel_asset_ids"]}
    board = {
        "title": spec["title"],
        "synopsis": spec["synopsis"],
        "pages": pages,
        "reading_direction": continuation.get("reading_direction", "rtl") if continuation else "rtl",
        "output_language": language,
        "novel_visual_profile": {**plan["visual_profile"], "output_language": language},
        "novel_assets": [
            {k: v for k, v in a.items() if k not in {"appearances", "acting_notes"}}
            for a in plan["assets"] if a["id"] in selected
        ],
    }
    episode.status = "scripted"
    await db.delete(draft)
    await generation_service.save_storyboard(db, episode.id, board)
    return board
