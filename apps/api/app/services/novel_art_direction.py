"""The same book art direction guides the storyboard, reference sheets and final panels."""

from app.schemas.novel_adaptation import VisualProfile

_TECHNIQUE = {
    "manga_ink": (
        "Japanese print manga, drawn in expressive pen lines. Design the face around the gaze: "
        "shape the upper lashes, iris highlights, brows and small mouth to show the specific emotion. "
        "Group hair into distinct locks and leave deliberate highlights in the ink. Vary the line weight "
        "at overlaps; draw the nose bridge and cheek with a few light strokes. Keep skin matte, with a "
        "broad flat base and a small shadow under the fringe or chin. Reserve cheek hatching and sweat "
        "marks for the beat that earns them. Let the darkest ink lead the eye to a single expression, "
        "hand or prop. Show the setting in the establishing shot; a quiet reaction can sit against paper "
        "or a flat field of tone."
    ),
    "anime_cel": (
        "Japanese TV anime frame: clean tapered contour lines, readable silhouettes, flat local colors, "
        "two or three discrete cel-shaded shadow values, restrained highlights and hand-painted backgrounds."
    ),
    "anime_key_visual": (
        "Japanese anime key visual: refined linework, layered costume detail, luminous rim lighting, "
        "richly painted backgrounds and a polished promotional illustration finish."
    ),
}
_PALETTE = {
    "color": "Full color throughout. Give skin, hair, costumes, props and backgrounds their own local colors.",
    "limited": "Use a deliberately limited palette with selective accent colors.",
    "monochrome": "Black-and-white artwork. Express lighting through ink values and tones.",
}


def art_direction(profile: dict) -> str:
    settings = VisualProfile.from_saved(profile)
    follow_manga = profile.get("follow_manga_style", False)
    notes = (
        ["Match the provided manga interior pages for line weight, facial design, inking, shadow shapes, "
         "and palette. Keep monochrome artwork monochrome and color artwork in its source palette."]
        if follow_manga else [_TECHNIQUE.get(settings.style_preset), settings.style, *settings.tags]
    )
    for label, value in (("World", settings.world), ("Era", settings.era), ("Region", settings.region),
                         ("Cast", settings.cast_notes)):
        if value:
            notes.append(f"{label}: {value}.")
    if not follow_manga:
        notes.append(_PALETTE[settings.color_mode])
    return " ".join(n.strip() for n in notes if n and n.strip())


def style_reference_note(count: int, offset: int = 0, *, follow_manga=False) -> str:
    if count == 0:
        return ""
    numbers = ", ".join(str(i) for i in range(offset + 1, offset + count + 1))
    palette = ("Follow the manga interior pages for the palette." if follow_manga else
               "Apply the book's selected color mode even when the reference uses a different palette.")
    return (
        f"Style reference image(s) {numbers} guide line weight, facial stylization, shadow shapes and lighting. "
        f"{palette} "
        "Keep the scene and cast specified in the panel description. Omit logos, subtitles, lettering, "
        "watermarks, borders and player overlays from every reference."
    )
