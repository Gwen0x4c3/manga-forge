"""Pack ordered visual references into numbered contact sheets for image providers."""

import io
import math
import re

from PIL import Image, ImageDraw, ImageOps

AGY_MAX_IMAGE_INPUTS = 3

_IMAGE_NUMBERS = re.compile(r"\b(?:style reference image\(s\)|images?)\s+(\d+(?:,\s*\d+)*)", re.I)


def label_reference_numbers(prompt: str, numbers: list[int]) -> str:
    def replace(match):
        indices = [int(n) for n in match[1].split(",")]
        if any(n < 1 or n > len(numbers) for n in indices):
            return match[0]
        return "reference " + ", ".join(f"R{numbers[n - 1]}" for n in indices)

    return _IMAGE_NUMBERS.sub(replace, prompt)


def png_bytes(im: Image.Image) -> bytes:
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def pack_reference_images(images: list[tuple[bytes, str]], max_inputs: int) -> list[tuple[bytes, str]]:
    """Leave inputs within budget intact. Otherwise label every tile in original input order."""
    if len(images) <= max_inputs:
        return images
    per_sheet = max(min(4, max_inputs), math.ceil(len(images) / max_inputs))
    sheets = []
    for start in range(0, len(images), per_sheet):
        group = images[start:start + per_sheet]
        cols = math.ceil(math.sqrt(len(group)))
        tile = min(768, 2048 // cols)
        sheet = Image.new("RGB", (cols * tile, math.ceil(len(group) / cols) * tile), "white")
        draw = ImageDraw.Draw(sheet)
        for pos, (data, _) in enumerate(group):
            x, y = (pos % cols) * tile, (pos // cols) * tile
            with Image.open(io.BytesIO(data)) as source:
                thumb = ImageOps.contain(source.convert("RGB"), (tile - 8, tile - 36))
            sheet.paste(thumb, (x + (tile - thumb.width) // 2, y + 32))
            draw.text((x + 8, y + 4), f"R{start + pos + 1}", fill="black", font_size=22)
        sheets.append((png_bytes(sheet), "image/png"))
    return sheets
