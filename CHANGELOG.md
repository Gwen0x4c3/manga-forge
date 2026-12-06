# Changelog

This file records user-facing changes to MangaForge. New entries go under
`Unreleased` until they ship.

## [Unreleased]

- The Codex ImageGen provider supports selecting a launch command for sign-in checks and drawing. Docker deployments can share the Linux CLI and a persistent sign-in volume between the API and worker. [Docker setup](docs/docker.md#codex-imagegen)
- Novel adaptations and novel-backed manga continuations can now produce an episode in one background job, from reading the selected chapters through lettering. Automatic production reviews the storyboard, checks selected finished drawings against their references and limits extra redraws to the book’s allowance.

## [0.4.0] - 2026-12-03

### Added

- Manga continuations and novel adaptations can use an inset reveal layout. A small opening shot leads into a borderless focal image and a closing beat. The renderer draws the full page in one request and reserves space for dialogue.
- The illustrated [parallel timelines tutorial](https://gwen0x4c3.github.io/manga-forge/guides/parallel-timelines/) follows a chapter from its fork point to a four-page alternate ending. It includes a practice chapter and the director instructions used in the workbench.

### Changed

- Continuity review on a fork now respects deliberate plot changes in the director’s instructions. New continuation storyboards follow the project’s reading direction.
- Continuation drawing uses pinned source art and character references to preserve the look of a series across pages.

## [0.3.1] - 2026-12-02

### Changed

- Novel adaptations and source-guided continuations use gestures, expressions and silent panels for beats readers can see. The script keeps spoken requests, refusals and promises when another character needs to hear them, along with dialogue that reveals a mistaken identity or hidden motive.
- Each new page uses the previous page's lettering for continuity. The storyboard request viewer shows both the writing and drawing instructions. Page planning uses two text stages and may request a dialogue edit before illustration.

## [0.3.0] - 2026-12-02

### Added

- The workbench interface switches between Simplified Chinese and English from the header, remembers the choice, and opens in the browser language when it is one of the two. Built-in widget text follows the same language.

### Changed

- Manga continuations stage the next novel passage with cast portraits and earlier manga style samples. The illustrated guide shows the source selection, storyboard inputs and a side-by-side comparison with an official panel.

## [0.2.0] - 2026-12-01

### Added

- Continue an imported manga from a passage in its source novel. Review the suggested starting point, adjust it across cuts or flashbacks, and carry the adopted pages and character designs into the next installment.
- Review a worked example that sets aside the official pages, adapts the same telephone exchange from the novel, and compares two renders with different reference inputs.
- Bilingual project website with finished manga samples, workbench screenshots, and a self-hosting guide.
- Docker Compose deployment from versioned GitHub Container Registry images for x86-64 and ARM64.

### Changed

- Novel storyboards can cut to either participant in a conversation. Offscreen speech has its own editable, tailless balloon style. Two newly scripted balloons sharing a row follow the page's reading direction.
- Agy packs excess visual references into numbered sheets for whole pages and panel redraws. Each whole-page request reserves its last attachment for the layout guide.

### Upgrading

- Apply the new novel-continuation migration with `make migrate` for a source installation. Docker Compose runs migrations on startup. [Docker upgrade guide](docs/docker.md#upgrade)

## [0.1.0] - 2026-11-30

First stable release of the self-hosted MangaForge workbench.

### Added

- Import local manga or MangaDex chapters, read right-to-left spreads, and extract recurring characters, props, relationships, and unresolved plot threads.
- Draft new chapters using series memory and visual references, review each storyboard, and carry the finished chapter's events back into the series memory.
- Adapt illustrated EPUB, TXT, and Markdown novels across volumes. Reuse character designs and illustrations, split or merge chapters by pacing, and review each page's source passages, prompt, and references before drawing.
- Generate a complete page in one image request, then edit individual panels and dialogue balloons. Read finished chapters as a strip, right-to-left spreads, or a thumbnail gallery. Export to PDF, CBZ, or a vertical PNG strip.
- Configure separate providers for writing, vision, image generation, and embeddings, with task progress and usage reporting.
- Use a responsive workbench and chapter reader on desktop or mobile.

### Known limitations

- Keep the Google Flow browser connector paused. Google reported unusual activity during testing. See the [Flow note](README.md#google-flow).

[Unreleased]: https://github.com/Gwen0x4c3/manga-forge/compare/v0.4.0...main
[0.4.0]: https://github.com/Gwen0x4c3/manga-forge/releases/tag/v0.4.0
[0.3.1]: https://github.com/Gwen0x4c3/manga-forge/releases/tag/v0.3.1
[0.3.0]: https://github.com/Gwen0x4c3/manga-forge/releases/tag/v0.3.0
[0.2.0]: https://github.com/Gwen0x4c3/manga-forge/releases/tag/v0.2.0
[0.1.0]: https://github.com/Gwen0x4c3/manga-forge/releases/tag/v0.1.0
