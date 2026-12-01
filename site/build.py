"""Build the static MangaForge site. Usage: python3 site/build.py OUTPUT."""
import argparse
import html
import json
import shutil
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
    "novel_ch1_thumbnails.webp",
    "source_guided_reader.webp",
    "source_guided_official_detail.webp",
)


def docker_command() -> str:
    guide = (REPO / "docs" / "docker.md").read_text(encoding="utf-8")
    sections = ("## Install", "### Latest release", "### First startup")
    commands = []
    for section in sections:
        body = guide.split(f"\n{section}\n", 1)[1]
        commands.append(body.split("```sh\n", 1)[1].split("\n```", 1)[0])
    return "(\nset -eu\n\n" + "\n\n".join(commands) + "\n)"


def build(output: Path) -> None:
    assets = output / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    for name in ("tokens.css", "base.css", "style.css", "site.js"):
        shutil.copyfile(HERE / name, output / name)
    for name in IMAGES:
        shutil.copyfile(SHOWCASE / name, assets / name)
    for name in ("continuation.webp", "color_manga_editor.webp", "mark.svg"):
        shutil.copyfile(HERE / "assets" / name, assets / name)
    template = Template((HERE / "page.html").read_text(encoding="utf-8"))
    comparison = Template((HERE / "guides" / "phone-comparison.html").read_text(encoding="utf-8"))
    guide_template = Template((HERE / "guides" / "source-guided.html").read_text(encoding="utf-8"))
    locales = json.loads((HERE / "locales.json").read_text(encoding="utf-8"))
    docker_setup = html.escape(docker_command())
    for locale, labels in locales.items():
        folder = output if locale == "en" else output / "zh"
        folder.mkdir(exist_ok=True)
        values = {key: html.escape(value) for key, value in labels.items()}
        values["docker_command"] = docker_setup
        values["phone_comparison"] = comparison.substitute(values, assets=values["root"] + "assets/")
        (folder / "index.html").write_text(template.substitute(values), encoding="utf-8")
        guide_folder = folder / "guides" / "source-guided-continuation"
        guide_folder.mkdir(parents=True, exist_ok=True)
        guide_root = "../../" if locale == "en" else "../../../"
        body = Template((HERE / "guides" / f"source-guided.{locale}.html").read_text(encoding="utf-8"))
        values.update(assets=guide_root + "assets/", guide_root=guide_root)
        values["phone_comparison"] = comparison.substitute(values)
        values["body"] = body.substitute(values)
        (guide_folder / "index.html").write_text(guide_template.substitute(values), encoding="utf-8")
    (output / ".nojekyll").touch()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
