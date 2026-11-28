"""Read standard local EPUB spine documents and raster illustrations without fetching resources."""

import posixpath
import re
import stat
from dataclasses import dataclass, field
from io import BytesIO
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

from PIL import Image, UnidentifiedImageError

from app.services.novel_svg import vector_png

MAX_EPUB_BYTES = 64 * 1024 * 1024
MAX_UNPACKED_BYTES = 192 * 1024 * 1024
MAX_XML_BYTES = 16 * 1024 * 1024
MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_IMAGE_PIXELS = 32_000_000

IMAGE_TYPES = {
    "PNG": ("png", "image/png"),
    "JPEG": ("jpg", "image/jpeg"),
    "WEBP": ("webp", "image/webp"),
    "GIF": ("gif", "image/gif"),
}
IMAGE_MEDIA_TYPES = {media_type for _, media_type in IMAGE_TYPES.values()}
HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
PARAGRAPHS = {"p", "li", "pre", "dt", "dd"}
STRUCTURE = {"article", "aside", "blockquote", "body", "div", "figure", "section", "ol", "ul"}
IGNORE = {"script", "style", "nav", "head", "rt", "rp", "figcaption"}
XLINK_HREF = "{http://www.w3.org/1999/xlink}href"


class EpubFormatError(ValueError):
    pass


class IllustrationFormatError(ValueError):
    pass


@dataclass(frozen=True)
class Raster:
    data: bytes
    extension: str
    media_type: str


@dataclass(frozen=True)
class SourceIllustration:
    raster: Raster
    filename: str
    original_path: str | None = None
    paragraph_number: int | None = None
    alt: str | None = None
    caption: str | None = None
    role: str = "illustration"


@dataclass
class ParsedChapter:
    title: str
    paragraphs: list[str]
    illustrations: list[SourceIllustration] = field(default_factory=list)


@dataclass(frozen=True)
class ManifestItem:
    path: str
    media_type: str
    properties: set[str]


def read_raster(data: bytes) -> Raster:
    if not 0 < len(data) <= MAX_IMAGE_BYTES:
        raise IllustrationFormatError("单张插图须小于 20 MiB")
    try:
        with Image.open(BytesIO(data), formats=list(IMAGE_TYPES)) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise IllustrationFormatError("插图超过 3200 万像素")
            extension, media_type = IMAGE_TYPES[image.format]
            image.verify()
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise IllustrationFormatError("插图须为有效的 PNG、JPEG、WebP 或 GIF 图片") from exc
    return Raster(data, extension, media_type)


def safe_href(document: str, href: str) -> str | None:
    try:
        parsed = urlsplit(href)
    except ValueError:
        return None
    if parsed.scheme or parsed.netloc or not parsed.path:
        return None
    relative = unquote(parsed.path)
    if relative.startswith("/") or "\\" in relative or "\x00" in relative or ":" in relative:
        return None
    path = posixpath.normpath(posixpath.join(posixpath.dirname(document), relative))
    return path if path != ".." and not path.startswith("../") else None


def tag(element: ET.Element) -> str:
    return element.tag.rsplit("}", 1)[-1].lower()


def text_parts(element: ET.Element) -> list[str]:
    parts = [element.text or ""]
    for child in element:
        name = tag(child)
        if name == "br":
            parts.append("\n")
        elif name not in IGNORE | {"img", "image", "svg", "figure"}:
            parts.extend(text_parts(child))
        parts.append(child.tail or "")
    return parts


def element_text(element: ET.Element) -> str:
    return re.sub(r"[\t\r\n ]+", " ", "".join(text_parts(element))).strip()


def read_xml(archive: ZipFile, path: str) -> ET.Element:
    try:
        info = archive.getinfo(path)
    except KeyError as exc:
        raise EpubFormatError(f"EPUB 缺少资源：{path}") from exc
    if info.file_size > MAX_XML_BYTES:
        raise EpubFormatError("EPUB 中的章节或清单超过 16 MiB")
    data = archive.read(info)
    # ElementTree itself never opens external URLs. Reject DTD entity declarations before parsing.
    scan = data.replace(b"\0", b"")
    if re.search(rb"<!ENTITY\b|<!DOCTYPE[^>]*\[", scan, re.IGNORECASE):
        raise EpubFormatError("EPUB XML 含不支持的实体声明")
    try:
        return ET.fromstring(data)
    except ET.ParseError as exc:
        raise EpubFormatError(f"EPUB 中的 XHTML 或 XML 无法读取：{path}") from exc


def validate_archive(archive: ZipFile) -> set[str]:
    members = archive.infolist()
    if len(members) > 10_000 or sum(member.file_size for member in members) > MAX_UNPACKED_BYTES:
        raise EpubFormatError("EPUB 文件过多或解压体积超过 192 MiB")
    paths = set()
    for member in members:
        name = member.filename.rstrip("/")
        if (
            not name or name != member.orig_filename.rstrip("/") or name.startswith("/")
            or "\\" in name or ":" in name or any(part in {".", "..", ""} for part in name.split("/"))
            or stat.S_ISLNK(member.external_attr >> 16) or member.flag_bits & 1 or name in paths
        ):
            raise EpubFormatError("EPUB 包含不安全的资源路径、重复资源或加密文件")
        paths.add(name)
    return paths


def document_chapters(
    root: ET.Element,
    document: str,
    read_picture,
    cover_paths: set[str],
    cover_document: bool,
) -> list[ParsedChapter]:
    body = next((node for node in root.iter() if tag(node) == "body"), root)
    title = next((element_text(node) for node in root.iter() if tag(node) == "title" and element_text(node)), "")
    bound = min((int(tag(node)[1]) for node in body.iter() if tag(node) in HEADINGS), default=1)
    chapters: list[ParsedChapter] = []
    current = ParsedChapter(title or "正文", [])
    has_heading = False

    def picture(node: ET.Element, caption: str | None) -> None:
        href = node.get("src") or node.get("href") or node.get(XLINK_HREF)
        path = safe_href(document, href) if href else None
        raster = read_picture(path) if path else None
        if raster is None:
            return
        alt = node.get("alt") or node.get("aria-label")
        current.illustrations.append(SourceIllustration(
            raster=raster,
            filename=posixpath.basename(path)[:255],
            original_path=path[:1000],
            paragraph_number=len(current.paragraphs) or None,
            alt=alt[:4000] if alt else None,
            caption=caption[:4000] if caption else None,
            role="cover" if cover_document or path in cover_paths else "illustration",
        ))

    def walk(node: ET.Element, caption: str | None = None) -> None:
        nonlocal current, has_heading
        name = tag(node)
        if name in IGNORE:
            return
        if name in {"img", "image"}:
            picture(node, caption)
            return
        if name in HEADINGS:
            text = element_text(node)
            if text and not cover_document and int(name[1]) == bound:
                if has_heading and current.paragraphs:
                    chapters.append(current)
                    current = ParsedChapter(text[:255], [])
                else:
                    current.title = text[:255]
                has_heading = True
            return
        if name == "figure":
            caption = next((element_text(child) for child in node if tag(child) == "figcaption"), caption)
        is_text_block = name in PARAGRAPHS or (
            name in STRUCTURE and not any(tag(child) in PARAGRAPHS | STRUCTURE | HEADINGS for child in node)
        )
        if is_text_block:
            text = element_text(node)
            if text and not cover_document:
                current.paragraphs.append(text)
            for child in node.iter():
                if child is not node and tag(child) in {"img", "image"}:
                    picture(child, caption)
            return
        for child in node:
            walk(child, caption)

    walk(body)
    if current.paragraphs or current.illustrations:
        chapters.append(current)
    return chapters


def parse_epub(raw: bytes) -> tuple[str | None, list[ParsedChapter]]:
    if not 0 < len(raw) <= MAX_EPUB_BYTES:
        raise EpubFormatError("EPUB 大小上限为 64 MiB")
    try:
        with ZipFile(BytesIO(raw)) as archive:
            available = validate_archive(archive)
            container = read_xml(archive, "META-INF/container.xml")
            rootfile = next((node.get("full-path") for node in container.iter() if tag(node) == "rootfile"), None)
            package = safe_href("", rootfile) if rootfile else None
            if package is None:
                raise EpubFormatError("EPUB 不包含有效的 OPF 清单")
            opf = read_xml(archive, package)
            title = next((element_text(node) for node in opf.iter() if tag(node) == "title"), None)
            manifest = {}
            for node in opf.iter():
                if tag(node) == "item" and node.get("id") and (path := safe_href(package, node.get("href", ""))):
                    manifest[node.get("id")] = ManifestItem(
                        path, node.get("media-type", ""), set(node.get("properties", "").split()),
                    )
            epub2_cover_ids = {
                node.get("content") for node in opf.iter() if tag(node) == "meta" and node.get("name") == "cover"
            }
            covers = {
                item.path for ident, item in manifest.items()
                if "cover-image" in item.properties or ident in epub2_cover_ids
            }
            cover_documents = {
                safe_href(package, node.get("href", "")) for node in opf.iter()
                if tag(node) == "reference" and node.get("type") == "cover"
            }
            picture_paths = {
                item.path for item in manifest.values()
                if item.media_type in IMAGE_MEDIA_TYPES or item.media_type == "image/svg+xml"
            }
            rasters: dict[str, Raster | None] = {}
            raster_bytes = 0

            def read_picture(path: str) -> Raster | None:
                nonlocal raster_bytes
                if path not in rasters:
                    if path not in available or (
                        path not in picture_paths and path.rsplit(".", 1)[-1].lower()
                        not in {"png", "jpg", "jpeg", "webp", "gif", "svg"}
                    ) or archive.getinfo(path).file_size > MAX_IMAGE_BYTES:
                        rasters[path] = None
                    else:
                        try:
                            data = archive.read(path)
                            if path.lower().endswith(".svg"):
                                data = vector_png(data)
                            rasters[path] = read_raster(data) if data else None
                        except IllustrationFormatError:
                            rasters[path] = None
                        if rasters[path]:
                            raster_bytes += len(rasters[path].data)
                            if raster_bytes > MAX_UNPACKED_BYTES:
                                raise EpubFormatError("EPUB 插图转换后的总体积超过 192 MiB")
                return rasters[path]

            chapters: list[ParsedChapter] = []
            unanchored: list[SourceIllustration] = []
            for entry in opf.iter():
                item = manifest.get(entry.get("idref")) if tag(entry) == "itemref" else None
                if not item or "nav" in item.properties:
                    continue
                is_cover = (
                    item.path in cover_documents or "cover" in item.properties
                    or (bool(covers) and posixpath.basename(item.path).rsplit(".", 1)[0].lower() == "cover")
                )
                if entry.get("linear") == "no" and not is_cover:
                    continue
                if item.media_type not in {"application/xhtml+xml", "text/html", "image/svg+xml"}:
                    continue
                document = read_xml(archive, item.path)
                for chapter in document_chapters(document, item.path, read_picture, covers, is_cover):
                    if chapter.paragraphs:
                        chapter.illustrations[:0] = unanchored
                        unanchored = []
                        chapters.append(chapter)
                    else:
                        unanchored.extend(chapter.illustrations)
            if not chapters:
                raise EpubFormatError("EPUB 没有可读取的正文章节")
            chapters[-1].illustrations.extend(unanchored)
            seen_covers = {
                illustration.original_path
                for chapter in chapters for illustration in chapter.illustrations
                if illustration.role == "cover"
            }
            for path in sorted(covers - seen_covers):
                if raster := read_picture(path):
                    chapters[0].illustrations.insert(0, SourceIllustration(
                        raster, posixpath.basename(path)[:255], original_path=path[:1000], role="cover",
                    ))
            return title[:255] if title else None, chapters
    except (BadZipFile, RuntimeError, NotImplementedError, OSError, RecursionError) as exc:
        raise EpubFormatError("不能读取该 EPUB 文件") from exc
