# Contributing to MangaForge

Issues and pull requests are welcome in English or Chinese. [Open an issue](https://github.com/Gwen0x4c3/manga-forge/issues/new/choose)

## Pull requests

Set up the app using the [local quick start](README.md#run-locally). Open a PR against
`main`, explain the change, and include the checks you ran. For UI work, include a
screenshot or describe the route and actions reviewers should try.

Install FFmpeg for the video tests.

```sh
make lint
.venv/bin/python -m pytest apps/api/tests -q
npm --prefix apps/web run build
```

Add a short entry under `Unreleased` in [CHANGELOG.md](CHANGELOG.md) when a change
affects users. Describe any database migration or configuration change in the PR.

The English and Chinese project website share a template in `site/`. Build a
local preview with `python3 site/build.py /tmp/mangaforge-site` and serve that
directory with `python3 -m http.server --directory /tmp/mangaforge-site`.

## UI strings

The web app (`apps/web`) uses [i18next](https://www.i18next.com/) with typed keys. UI text lives in
`apps/web/src/locales/{zh-CN,en-US}/<namespace>.json`: one namespace per page or feature, plus
`common` for shared actions and enum labels. In a component call `useTranslation('<namespace>')`
and use `t()`; in plain modules import `i18n` from `@/i18n` and call `i18n.t()` inside functions,
never at module scope. `npm --prefix apps/web run build` fails on a key missing from `zh-CN`, and
every `zh-CN` key needs an `en-US` counterpart.


## Releasing

1. Choose the next version. Move the notes from `Unreleased` to a dated section,
   leave an empty `Unreleased` section above it, and update the comparison links.
   Keep the API package, OpenAPI metadata, and Worker package at the release version.
2. Merge the release changes and wait for CI on `main`. Tag that commit with an
   annotated `vMAJOR.MINOR.PATCH` tag and push it.
3. Publish a GitHub Release from the existing tag. Use the corresponding changelog
   section as the release notes and mark stable releases as latest. Use `make migrate`
   when upgrading an installation that needs a schema migration.
