<h1 align="center">MangaForge</h1>
<p align="center"><strong>An open-source AI studio for continuing manga series</strong></p>
<p align="center">
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white" alt="Python 3.12+"></a>
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI"></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB" alt="React 19"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>
<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>
<p align="center"><a href="#continue-a-manga">Manga continuation</a> · <a href="#adapt-a-novel">Novel adaptation</a> · <a href="#run-locally">Quick start</a></p>

Import a manga series and MangaForge extracts its cast, props and unresolved plot threads chapter by chapter. Pick the characters and threads you want to revisit, then storyboard and draw the next chapter. You can also adapt a novel one volume at a time.

<a href="docs/assets/showcase/rtl_reader.jpg"><img src="docs/assets/showcase/rtl_reader.jpg" width="900" alt="Generated continuation of Uncle from Another World open in the right-to-left spread reader"></a>

## Continue a manga

### Read the source and build a reference library

Import local pages, archives or MangaDex chapters. MangaForge reads spreads and dialogue in order, then crops character, costume and prop references from the artwork. In this *Uncle from Another World* project, opening a character shows their reference images and chapter appearances.

| Chapter workbench | Visual asset library |
| :---: | :---: |
| <a href="docs/assets/showcase/project_workbench.jpg"><img src="docs/assets/showcase/project_workbench.jpg" width="410" alt="Chapter list, analysis status and continuation controls for Uncle from Another World"></a> | <a href="docs/assets/showcase/asset_library.jpg"><img src="docs/assets/showcase/asset_library.jpg" width="410" alt="Characters and props extracted from the manga with reference images"></a> |

<p>
  <a href="docs/assets/showcase/ref_ojisan.jpg"><img src="docs/assets/showcase/ref_ojisan.jpg" height="84" alt="Uncle"></a>
  <a href="docs/assets/showcase/ref_takafumi.jpg"><img src="docs/assets/showcase/ref_takafumi.jpg" height="84" alt="Takafumi"></a>
  <a href="docs/assets/showcase/ref_elf.jpg"><img src="docs/assets/showcase/ref_elf.jpg" height="84" alt="Elf"></a>
  <a href="docs/assets/showcase/ref_mabel.jpg"><img src="docs/assets/showcase/ref_mabel.jpg" height="84" alt="Mabel"></a>
  <a href="docs/assets/showcase/ref_fujimiya.jpg"><img src="docs/assets/showcase/ref_fujimiya.jpg" height="84" alt="Fujimiya"></a>
</p>

Five character references cropped from the source manga. From left to right are Uncle, Takafumi, Elf, Mabel and Fujimiya.

### Follow a thread across chapters

The character map shows who appears together. The timeline traces a plot thread from its first hint through later clues to its resolution. Before writing a scene, ask Story Detective a question and follow its chapter citations back to the source.

| Character appearances and relationships | Plot threads over time |
| :---: | :---: |
| <a href="docs/assets/showcase/story_atlas_characters.jpg"><img src="docs/assets/showcase/story_atlas_characters.jpg" width="410" alt="Character graph with portraits cropped from the source pages"></a> | <a href="docs/assets/showcase/story_atlas_timeline.jpg"><img src="docs/assets/showcase/story_atlas_timeline.jpg" width="410" alt="Clues across chapters and details of a selected plot thread"></a> |

### Storyboard and draw the next chapter

Choose a starting chapter and the cast and threads for your storyboard. The image model draws each complete page in one request, using its frame layout, reading order and character references for each shot. Set the lettering locally, move balloons or redraw a single expression. Export the finished pages as PDF, CBZ or a vertical PNG strip.

| Look up a story detail | Edit balloons and lettering |
| :---: | :---: |
| <a href="docs/assets/showcase/story_atlas_qa.jpg"><img src="docs/assets/showcase/story_atlas_qa.jpg" width="410" alt="Story Detective answer with links to the relevant chapters"></a> | <a href="docs/assets/showcase/bubble_studio.jpg"><img src="docs/assets/showcase/bubble_studio.jpg" width="410" alt="Bubble selection on a manga page with its lettering controls"></a> |

**Generated continuation** · Chapter 5 picks up at the end of chapter 4. Its events and new clues are saved to the series memory before chapter 6 is drawn. Select a page to view it at full resolution.

| Chapter 5 · Page 1 | Chapter 6 · Page 2 |
| :---: | :---: |
| <a href="docs/assets/showcase/ep5_vertical_p1.jpg"><img src="docs/assets/showcase/ep5_vertical_p1.jpg" width="300" alt="A black-and-white continuation page with vertical dialogue"></a> | <a href="docs/assets/showcase/ep6_p2.jpg"><img src="docs/assets/showcase/ep6_p2.jpg" width="300" alt="A finished black-and-white page from the following chapter"></a> |

## Adapt a novel

Import EPUB, TXT or Markdown volumes. Character designs and book illustrations carry across volumes. Split a chapter into several episodes or combine chapters into one. Choose the comic language, art direction and page count, then preview the full-page prompt, edit individual shots and dialogue, and check the attached references before rendering.

| Storyboard and character references | Finished page · A New Face at the Door |
| :---: | :---: |
| <a href="docs/assets/showcase/novel_storyboard_review.jpg"><img src="docs/assets/showcase/novel_storyboard_review.jpg" width="365" alt="Three-panel storyboard with paragraph evidence and assigned character images"></a> | <a href="docs/assets/showcase/novel_doorstep_ink.webp"><img src="docs/assets/showcase/novel_doorstep_ink.webp" width="365" alt="Shigure introduces herself at the door and Hiromichi mistakes her for Haruka"></a> |

This scene draws on the premise of volume one of Riku Misora’s *I Kissed My Girlfriend’s Little Sister*. Kakito Kato’s manga adaptation supplied the character references. Codex ImageGen drew the greeting, the reaction close-up and the two-shot in a single page request. MangaForge added the Simplified Chinese lettering locally. [Official manga preview](https://www.ganganonline.com/title/1552/chapter/65929)

## Stack and models

The web app uses React 19, TypeScript, Vite and Semi UI. FastAPI serves the project and generation APIs. Celery and Redis run analysis and drawing jobs. MySQL stores story records and storyboards, MinIO holds the artwork, and Qdrant supports vector retrieval. [Architecture](docs/architecture.md)

The Model Hub lets you select separate providers for writing, vision, image generation and embeddings. The usage dashboard shows latency, tokens and cache hits by task. Image backends include the local Codex CLI, OpenAI, Gemini and ComfyUI.

<details>
<summary>View the Model Hub and usage dashboard</summary>

| Model roles and providers | Model usage |
| :---: | :---: |
| <a href="docs/assets/showcase/model_hub.jpg"><img src="docs/assets/showcase/model_hub.jpg" width="410" alt="Provider selection for writing, vision and image generation"></a> | <a href="docs/assets/showcase/usage_dashboard.jpg"><img src="docs/assets/showcase/usage_dashboard.jpg" width="410" alt="Token usage, latency and cache metrics"></a> |

</details>

## Run locally

Install uv, Node.js 22.13+, Docker and Docker Compose. From the repository root, run the following commands.

```sh
cp -n .env.example .env
make install
make infra
# Wait for MySQL to be ready before migrating
make migrate
make -j3 api web worker
```

Open the workspace and select your providers in the Model Hub. For local Codex image generation, run `codex login` as the account that runs the API and worker. [Local workspace](http://localhost:5173) · [API docs](http://localhost:8000/docs) · [Configuration](.env.example)

To have your own agent find character references and upload them to the asset library, run `npx skills add gwen0x4c3/manga-forge` in the agent’s project directory. [Asset curator skill](skills/manga-forge-asset-curator/SKILL.md)

<a id="google-flow"></a>

> **Google Flow** · Please avoid MangaForge’s Flow browser automation for uploads or generation. Google flagged unusual activity during testing. If the extension is connected, choose **暂停接收任务** in its popup to pause incoming tasks.

[MIT license](LICENSE)
