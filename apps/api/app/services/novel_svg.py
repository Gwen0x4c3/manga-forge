"""Rasterize self-contained vector illustrations from an EPUB for vision and image providers."""

import math
import re
from xml.etree import ElementTree as ET

from resvg_py import svg_to_bytes

_GRAPHICS = {
    "svg",
    "g",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "title",
    "desc",
    "defs",
    "linearGradient",
    "radialGradient",
    "stop",
    "clipPath",
    "mask",
    "text",
    "tspan",
}


def vector_png(data: bytes) -> bytes | None:
    try:
        svg = data.decode("utf-8-sig")
        if "<!DOCTYPE" in svg or "<!ENTITY" in svg:
            return None
        root = ET.fromstring(svg)
        if root.tag.rsplit("}", 1)[-1] != "svg":
            return None
        # Pass only static geometry and local paint references to the native renderer.
        for node in root.iter():
            if node.tag.rsplit("}", 1)[-1] not in _GRAPHICS:
                return None
            for key, value in node.attrib.items():
                if key.rsplit("}", 1)[-1].lower() in {"href", "src", "base"}:
                    return None
                if "url(" in value.lower() and not re.fullmatch(r"url\(#[\w.-]+\)", value.strip()):
                    return None
        if root.get("viewBox"):
            _, _, w, h = map(float, re.split(r"[ ,]+", root.attrib["viewBox"].strip()))
        else:
            w = float(root.get("width", "0").removesuffix("px"))
            h = float(root.get("height", "0").removesuffix("px"))
        if not (math.isfinite(w) and math.isfinite(h) and w > 0 and h > 0):
            return None
        scale = 1500 / max(w, h)
        return svg_to_bytes(
            svg_string=svg,
            width=max(1, round(w * scale)),
            height=max(1, round(h * scale)),
            background="#ffffff",
            skip_system_fonts=True,
        )
    except (ET.ParseError, ValueError, RuntimeError, OverflowError):
        return None
