"""Build the static MangaForge site. Usage: python3 site/build.py OUTPUT."""
import argparse
import html
import json
import shutil
import zipfile
from pathlib import Path
from string import Template

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
SHOWCASE = REPO / "docs" / "assets" / "showcase"
IMAGES = (
    "novel_ch1_p10.webp",
    "novel_ch1_p26.webp",
    "novel_phone_holdout.webp",
    "novel_phone_official_detail.webp",
    "novel_phone_style_only.webp",
    "novel_phone_official_panel.webp",
    "novel_phone_mangaforge_panel.webp",
    "guide_continuation_range.webp",
    "guide_continuation_plan.webp",
    "guide_continuation_panel.webp",
    "story_atlas_timeline.jpg",
    "source_guided_reader.webp",
    "source_guided_official_detail.webp",
)

WORKBENCH = (
    ("characters", SHOWCASE / "character_graph.webp", 1360, 880),
    ("clues", SHOWCASE / "clue_timeline.webp", 1360, 880),
    ("world", SHOWCASE / "world_rules.webp", 1360, 880),
    ("assets", SHOWCASE / "asset_library_items.webp", 1360, 880),
    ("layout", HERE / "assets" / "color_manga_editor.webp", 1600, 1001),
    ("reader", SHOWCASE / "novel_ch1_thumbnails.webp", 976, 651),
)


def docker_command() -> str:
    guide = (REPO / "docs" / "docker.md").read_text(encoding="utf-8")
    sections = ("## Install", "### Latest release", "### First startup")
    commands = []
    for section in sections:
        body = guide.split(f"\n{section}\n", 1)[1]
        commands.append(body.split("```sh\n", 1)[1].split("\n```", 1)[0])
    return "(\nset -eu\n\n" + "\n\n".join(commands) + "\n)"


def comparison_rows(template, beats, locale, labels, asset_root, heading):
    rows = []
    for beat in beats:
        official, generated = beat["official"], beat["generated"]
        captions = {key: html.escape(value) for key, value in beat[locale].items()}
        rows.append(template.substitute(
            captions,
            heading=heading,
            assets=asset_root,
            official_page=official,
            generated_page=generated,
            official_label=labels["official_label"].format(page=official),
            generated_label=labels["generated_label"].format(page=generated),
        ))
    return "\n".join(rows)


def font_links(locale):
    if locale == "zh":
        return ""
    return ('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n  '
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?'
            'family=Geist:wght@400;500;600&amp;family=Instrument+Serif:ital@0;1&amp;display=swap">')


def build(output: Path) -> None:
    assets = output / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    for name in ("tokens.css", "base.css", "style.css", "site.js", "gallery.js"):
        shutil.copyfile(HERE / name, output / name)
    vendor = Path("vendor/photoswipe")
    (output / vendor).mkdir(parents=True, exist_ok=True)
    for path in (HERE / vendor).iterdir():
        shutil.copyfile(path, output / vendor / path.name)
    for name in IMAGES:
        shutil.copyfile(SHOWCASE / name, assets / name)
    timeline_art = Path("haruka_moves_in")
    (assets / timeline_art).mkdir(exist_ok=True)
    for name in (
        "02-fork.webp", "03-branch.webp", "04-director.webp", "04a-source-art.webp",
        "05a-page-layout.webp", "07-reader.webp", "page-01.webp", "page-02.webp", "page-03.webp", "page-04.webp",
    ):
        shutil.copyfile(SHOWCASE / timeline_art / name, assets / timeline_art / name)
    for _, path, _, _ in WORKBENCH:
        shutil.copyfile(path, assets / path.name)
    for name in ("continuation.webp", "mark.svg"):
        shutil.copyfile(HERE / "assets" / name, assets / name)
    template = Template((HERE / "page.html").read_text(encoding="utf-8"))
    row = Template((HERE / "guides" / "episode-comparison.html").read_text(encoding="utf-8"))
    beats = json.loads((HERE / "guides" / "episode-comparison.json").read_text(encoding="utf-8"))
    with zipfile.ZipFile(assets / "doorstep-chapter.zip", "w") as chapter:
        for page in range(1, 7):
            name = f"remarriage_mf_p{page}.webp"
            shutil.copyfile(SHOWCASE / name, assets / name)
            chapter.write(assets / name, arcname=f"{page:02}.webp")
    for beat in beats:
        name = f"remarriage_original_p{beat['official']}.webp"
        shutil.copyfile(SHOWCASE / name, assets / name)
    guide_template = Template((HERE / "guides" / "guide.html").read_text(encoding="utf-8"))
    locales = json.loads((HERE / "locales.json").read_text(encoding="utf-8"))
    docker_setup = html.escape(docker_command())
    for locale, labels in locales.items():
        folder = output if locale == "en" else output / "zh"
        folder.mkdir(exist_ok=True)
        values = {key: html.escape(value) for key, value in labels.items()}
        values["font_links"] = font_links(locale)
        values["docker_command"] = docker_setup
        buttons, panes = [], []
        for key, path, width, height in WORKBENCH:
            title, caption = values["studio_" + key], values[key + "_caption"]
            url = values["root"] + "assets/" + path.name
            buttons.append(
                f'<button type="button" id="tab-{key}" aria-controls="pane-{key}" aria-labelledby="label-{key}">'
                f'<span id="label-{key}">{title}</span>'
                f'<span class="index-note"><span>{caption}</span></span></button>'
            )
            panes.append(
                f'<figure id="pane-{key}" class="workbench-pane">'
                f'<a data-preview href="{url}">'
                f'<img src="{url}" width="{width}" height="{height}" loading="lazy" decoding="async" '
                f'alt="{values[key + "_alt"]}"></a><figcaption><strong>{title}</strong> · {caption}</figcaption></figure>'
            )
        values["studio_buttons"] = "\n".join(buttons)
        values["studio_panes"] = "\n".join(panes)
        values["comparison_tabs"] = "\n".join(
            f'<button id="tab-beat-{b["generated"]}" aria-controls="beat-{b["generated"]}">'
            f'{html.escape(b[locale]["beat_title"])}</button>' for b in beats
        )
        values["episode_comparison"] = comparison_rows(row, beats, locale, values, values["root"] + "assets/", "h5")
        (folder / "index.html").write_text(template.substitute(values), encoding="utf-8")
        guide_root = "../../" if locale == "en" else "../../../"
        values.update(assets=guide_root + "assets/", guide_root=guide_root)
        values["episode_comparison"] = comparison_rows(row, beats, locale, values, values["assets"], "h3")
        for slug, source, prefix in (
            ("source-guided-continuation", "source-guided", "guide"),
            ("parallel-timelines", "timelines", "timeline_guide"),
        ):
            guide_folder = folder / "guides" / slug
            guide_folder.mkdir(parents=True, exist_ok=True)
            body = Template((HERE / "guides" / f"{source}.{locale}.html").read_text(encoding="utf-8"))
            page = guide_template.substitute(
                values, body=body.substitute(values), guide_slug=slug,
                guide_title=values[f"{prefix}_title"], guide_description=values[f"{prefix}_description"],
                guide_other_url=f"{guide_root}{'zh/' if locale == 'en' else ''}guides/{slug}/",
            )
            (guide_folder / "index.html").write_text(page, encoding="utf-8")
    (output / ".nojekyll").touch()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
