<h1 align="center">MangaForge</h1>
<p align="center"><strong>An open-source AI studio for continuing manga series</strong></p>
<p align="center">
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white" alt="Python 3.12+"></a>
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI"></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB" alt="React 19"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>
<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>
<p align="center"><a href="https://gwen0x4c3.github.io/manga-forge/">Project website</a> · <a href="#continue-a-manga">Manga continuation</a> · <a href="#adapt-a-novel">Novel adaptation</a> · <a href="#run-locally">Quick start</a> · <a href="#usage-notice">Usage notice</a></p>

MangaForge extracts the cast, props and unresolved plot threads from an existing manga so you can storyboard and draw its next chapter. It also adapts novels into comics across multiple volumes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/studio_desk_dark_en.webp">
  <img src="docs/assets/showcase/studio_desk_en.webp" width="900" alt="The workbench with a finished manga spread, page selector and recent projects">
</picture>

The workbench supports English and Simplified Chinese, with light, dark and sepia themes in the top bar. [Light](docs/assets/showcase/studio_desk_en.webp) · [Dark](docs/assets/showcase/studio_desk_dark_en.webp) · [Project library](docs/assets/showcase/project_library_en.webp)

## Continue a manga

### Read the source and build a reference library

Import local images, archives or MangaDex chapters. MangaForge follows the reading order and crops character, costume and prop references from the source pages.

| Chapter workbench | Visual asset library |
| :---: | :---: |
| <a href="docs/assets/showcase/project_workbench_en.jpg"><img src="docs/assets/showcase/project_workbench_en.jpg" width="410" alt="Chapter list, analysis status and continuation controls for Uncle from Another World"></a> | <a href="docs/assets/showcase/asset_library_items_en.webp"><img src="docs/assets/showcase/asset_library_items_en.webp" width="410" alt="Key items from the manga with the asset-type menu open"></a> |

<p>
  <a href="docs/assets/showcase/ref_ojisan.jpg"><img src="docs/assets/showcase/ref_ojisan.jpg" height="84" alt="Uncle"></a>
  <a href="docs/assets/showcase/ref_takafumi.jpg"><img src="docs/assets/showcase/ref_takafumi.jpg" height="84" alt="Takafumi"></a>
  <a href="docs/assets/showcase/ref_elf.jpg"><img src="docs/assets/showcase/ref_elf.jpg" height="84" alt="Elf"></a>
  <a href="docs/assets/showcase/ref_mabel.jpg"><img src="docs/assets/showcase/ref_mabel.jpg" height="84" alt="Mabel"></a>
  <a href="docs/assets/showcase/ref_fujimiya.jpg"><img src="docs/assets/showcase/ref_fujimiya.jpg" height="84" alt="Fujimiya"></a>
</p>

Five character references extracted from *Uncle from Another World*.

### Follow a thread across chapters

See who appears together, track a clue through to its resolution, or use Story Detective to find the chapter behind a plot detail. [Ask Story Detective](docs/assets/showcase/story_atlas_qa_en.jpg)

| Character appearances and relationships | Plot threads over time |
| :---: | :---: |
| <a href="docs/assets/showcase/character_graph_en.webp"><img src="docs/assets/showcase/character_graph_en.webp" width="410" alt="Character graph with portraits cropped from the source pages"></a> | <a href="docs/assets/showcase/clue_timeline_en.webp"><img src="docs/assets/showcase/clue_timeline_en.webp" width="410" alt="Clues across chapters and details of a selected plot thread"></a> |

### Storyboard and draw the next chapter

Choose the cast and plot threads, review the storyboard, then draw each complete page in one image request. Adjust a panel or its lettering and export to PDF, CBZ or a vertical PNG strip.

| World and story settings | Edit balloons and lettering |
| :---: | :---: |
| <a href="docs/assets/showcase/world_rules_en.webp"><img src="docs/assets/showcase/world_rules_en.webp" width="410" alt="The running story and world rules for Uncle from Another World"></a> | <a href="docs/assets/showcase/bubble_studio_en.jpg"><img src="docs/assets/showcase/bubble_studio_en.jpg" width="410" alt="Bubble selection on a manga page with its lettering controls"></a> |

**Generated continuation** · Chapter 5 picks up where chapter 4 ends. Its events and clues carry into chapter 6. [Right-to-left spread reader](docs/assets/showcase/rtl_reader_en.jpg)

| Chapter 5 · Page 1 | Chapter 6 · Page 2 |
| :---: | :---: |
| <a href="docs/assets/showcase/ep5_vertical_p1.jpg"><img src="docs/assets/showcase/ep5_vertical_p1.jpg" width="300" alt="A black-and-white continuation page with vertical dialogue"></a> | <a href="docs/assets/showcase/ep6_p2.jpg"><img src="docs/assets/showcase/ep6_p2.jpg" width="300" alt="A finished black-and-white page from the following chapter"></a> |

### Fork an alternate storyline

Fork at a chapter ending and give the next chapter a turning point or an ending of your own. In *You're Moving In Too?*, the story branches as Hiromichi reaches for the door. It really is Haruka, and she's brought enough luggage to stay.

| Fork point · last page of *The Visitor at the Door* | Alternate timeline · first page of *You're Moving In Too?* |
| :---: | :---: |
| <a href="docs/assets/showcase/remarriage_mf_p6.webp"><img src="docs/assets/showcase/remarriage_mf_p6.webp" width="300" alt="MangaForge's preceding chapter ends with Hiromichi looking through the peephole and reaching for the door"></a> | <a href="docs/assets/showcase/haruka_moves_in/page-01.webp"><img src="docs/assets/showcase/haruka_moves_in/page-01.webp" width="300" alt="First page on the MangaForge branch. Hiromichi opens the door and Haruka hugs him"></a> |

[Follow the illustrated fork tutorial](https://gwen0x4c3.github.io/manga-forge/guides/parallel-timelines/) · [Read the four-page chapter](https://gwen0x4c3.github.io/manga-forge/guides/parallel-timelines/#finished-pages)

### Continue from the source novel

*I Kissed My Girlfriend’s Little Sister*, volume 1. On the left is the second official installment (1-2). On the right are pages from MangaForge’s six-page continuation, drawn from the novel with cast and style references from the first installment (1-1). [Illustrated walkthrough](https://gwen0x4c3.github.io/manga-forge/guides/source-guided-continuation/#walkthrough) · [View all six pages](https://gwen0x4c3.github.io/manga-forge/guides/source-guided-continuation/#finished-pages)

| Official manga · Kakito Kato | MangaForge adaptation |
| :---: | :---: |
| <a href="https://www.ganganonline.com/title/1552/chapter/65929"><img src="docs/assets/showcase/remarriage_original_p3.webp" width="300" alt="The remarriage · p. 3"></a><br>p. 3 | <a href="docs/assets/showcase/remarriage_mf_p2.webp"><img src="docs/assets/showcase/remarriage_mf_p2.webp" width="300" alt="The remarriage · p. 2"></a><br>p. 2 |
| <a href="https://www.ganganonline.com/title/1552/chapter/65929"><img src="docs/assets/showcase/remarriage_original_p7.webp" width="300" alt="Who moves in · p. 7"></a><br>p. 7 | <a href="docs/assets/showcase/remarriage_mf_p4.webp"><img src="docs/assets/showcase/remarriage_mf_p4.webp" width="300" alt="Who moves in · p. 4"></a><br>p. 4 |
| <a href="https://www.ganganonline.com/title/1552/chapter/65929"><img src="docs/assets/showcase/remarriage_original_p13.webp" width="300" alt="The visitor · p. 13"></a><br>p. 13 | <a href="docs/assets/showcase/remarriage_mf_p6.webp"><img src="docs/assets/showcase/remarriage_mf_p6.webp" width="300" alt="The visitor · p. 6"></a><br>p. 6 |

## Adapt a novel

Import EPUB, TXT or Markdown and reuse character designs and book illustrations across volumes. **Produce next episode** takes the next passage through storyboarding, drawing and lettering. You can also edit shots, dialogue and references before drawing. [Storyboard review](docs/assets/showcase/novel_storyboard_review_en.jpg)

Episode 1 of **Riku Misora’s *I Kissed My Girlfriend’s Little Sister***. Codex drew page 10 and Agy drew page 26, each in one image request. MangaForge added the Simplified Chinese lettering.

| Page 10 · Haruka offers juice | Page 26 · The phone call |
| :---: | :---: |
| <a href="docs/assets/showcase/novel_ch1_p10.webp"><img src="docs/assets/showcase/novel_ch1_p10.webp" width="365" alt="Haruka offers a can of juice"></a> | <a href="docs/assets/showcase/novel_ch1_p26.webp"><img src="docs/assets/showcase/novel_ch1_p26.webp" width="365" alt="Hiromichi takes his father’s call at home"></a> |

**Finished-page reader** · Browse all 32 pages as thumbnails and open any page at full size.

<a href="docs/assets/showcase/novel_ch1_thumbnails_en.webp"><img src="docs/assets/showcase/novel_ch1_thumbnails_en.webp" width="900" alt="Thumbnail overview of all 32 finished pages in episode one"></a>

## On a phone

Under 60rem the global menu becomes a drawer, the reader gives the page the full width, and the editor fits the page and wraps its toolbar.

| Chapter reader | Manga editor | Novel source |
| :---: | :---: | :---: |
| <a href="docs/assets/showcase/mobile_reader_en.jpg"><img src="docs/assets/showcase/mobile_reader_en.jpg" width="230" alt="Chapter artwork fills the width beneath the compact mobile reader controls"></a> | <a href="docs/assets/showcase/mobile_editor_en.jpg"><img src="docs/assets/showcase/mobile_editor_en.jpg" width="230" alt="Chapter artwork and editing controls on a phone"></a> | <a href="docs/assets/showcase/mobile_novel_en.jpg"><img src="docs/assets/showcase/mobile_novel_en.jpg" width="230" alt="Novel source on a phone: the chapter picker sits above the reading column"></a> |

## Stack and models

React 19, TypeScript and Semi UI power the workbench. FastAPI serves the API, Celery and Redis run jobs, and MySQL, MinIO and Qdrant handle storage and retrieval. [Architecture](docs/architecture.md)

Choose providers for writing, vision, images and embeddings in the Model Hub and track usage by task. Image backends include Agy, the local Codex CLI, OpenAI, Gemini and ComfyUI.

<details>
<summary>View the Model Hub and usage dashboard</summary>

| Model roles and providers | Model usage |
| :---: | :---: |
| <a href="docs/assets/showcase/model_hub_en.jpg"><img src="docs/assets/showcase/model_hub_en.jpg" width="410" alt="Model assignments for writing, vision, illustration and embeddings"></a> | <a href="docs/assets/showcase/usage_dashboard_en.jpg"><img src="docs/assets/showcase/usage_dashboard_en.jpg" width="410" alt="Usage by date range, with daily trends and a log of model calls"></a> |

</details>

## Run locally

For a release with published container images, [deploy with Docker Compose](docs/docker.md) using the release’s Compose file.

Install uv, Node.js 22.13+, Docker and Docker Compose. From the repository root, run the following commands.

```sh
cp -n .env.example .env
make install
make infra
# Wait for MySQL to be ready before migrating
make migrate
make -j3 api web worker
```

Open the workspace and select your providers in the Model Hub. For Codex image generation, choose the CLI launch command (default `codex`) and sign in as the account running the API and worker. [Local workspace](http://localhost:5173) · [API docs](http://localhost:8000/docs) · [Configuration](.env.example) · [Codex in Docker](docs/docker.md#codex-imagegen)

To have your own agent find character references and upload them to the asset library, run `npx skills add gwen0x4c3/manga-forge` in the agent’s project directory. [Asset curator skill](skills/manga-forge-asset-curator/SKILL.md)

<a id="google-flow"></a>

> **Google Flow** · Please avoid MangaForge’s Flow browser automation for uploads or generation. Google flagged unusual activity during testing. If the extension is connected, choose **暂停接收任务** in its popup to pause incoming tasks.

## Usage notice

MangaForge is intended for personal learning and technical research. The manga samples, novel adaptations, and related materials showcased by this project are for personal study and technical demonstration only. **Please do not use them commercially.** Rights in the original works, characters, and other third-party materials belong to their respective rights holders.

Users are responsible for the materials they upload and the content they generate or share. Follow applicable laws and service terms, and obtain any required permission before importing, adapting, publishing, distributing, or commercially using third-party content. To the extent permitted by applicable law, the project maintainers disclaim liability arising from users’ misuse, infringement, or other unlawful conduct.

The software is released under the [MIT License](LICENSE).

[Latest release](https://github.com/Gwen0x4c3/manga-forge/releases/latest) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)
