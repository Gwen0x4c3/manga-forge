# MangaForge

**English** · [简体中文](README.zh-CN.md)

Turn a novel into manga or draw the next chapter of an existing series. MangaForge runs locally and lets you edit each panel’s storyboard and character references before drawing and lettering the page.

<a href="docs/assets/showcase/novel_doorstep_ink.webp"><img src="docs/assets/showcase/novel_doorstep_ink.webp" width="460" alt="Three full-color panels: Shigure introduces herself at the door, and Hiromichi mistakes her for Haruka."></a>

**A New Face at the Door** · A scene based on the premise of volume one of Riku Misora’s *I Kissed My Girlfriend’s Little Sister*. MangaForge drew the three panels with Codex ImageGen and added Simplified Chinese lettering. The character references came from Kakito Kato’s manga adaptation. [Official manga preview](https://www.ganganonline.com/title/1552/chapter/65929)

## Making a comic

- **Start with a novel.** Import EPUB, TXT or Markdown volumes and reuse their illustrations and character designs across the series. Choose the language, art direction and page count. Split one chapter into several episodes or combine chapters into one.
- **Continue a manga.** Import local pages or MangaDex chapters. Look up where characters appear and which plot threads are still open, then pick a chapter to continue from. [Character map](docs/assets/showcase/story_atlas_characters.jpg)
- **Finish the page.** Review each panel’s prompt and references before drawing. Redraw individual panels, move speech balloons, switch between horizontal and vertical lettering, and export to PDF, CBZ or a vertical PNG strip. [Lettering editor](docs/assets/showcase/bubble_studio.jpg)

## Run locally

Install uv, Node.js 22.13+, Docker and Docker Compose. Run these commands from the repository root.

```sh
cp -n .env.example .env
make install
make infra
# Wait for MySQL to be ready before migrating
make migrate
make -j3 api web worker
```

Open the workspace and select your text, vision and image models in the Model Hub. For local Codex image generation, run `codex login` as the account that runs the API and worker. [Open the local workspace](http://localhost:5173)

<a id="google-flow"></a>

> **Google Flow** · Please avoid MangaForge’s Flow browser automation for uploads or generation. Google flagged unusual activity during testing. If the extension is connected, choose **暂停接收任务** in its popup to pause incoming tasks.

[Configuration](.env.example) · [Asset curator skill](skills/manga-forge-asset-curator/SKILL.md) · [Architecture](docs/architecture.md) · [MIT license](LICENSE)
