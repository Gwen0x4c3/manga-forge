# Docker deployment

Install Docker with the Compose v2 plugin. MangaForge releases with Docker support publish `linux/amd64` and `linux/arm64` images to GitHub Container Registry, including support for Docker Desktop on Apple Silicon.

## Install

Run these commands in a shell with `curl` and `openssl`. Create a deployment directory, then choose one of the download commands below.

```sh
mkdir mangaforge
cd mangaforge
```

### Latest release

Resolve the latest stable release and download its Compose file. The same tag is used for both container images when you start the app. This requires the latest release's Docker images to be published and public. [Latest release](https://github.com/Gwen0x4c3/manga-forge/releases/latest)

```sh
release=$(curl -fsSL -o /dev/null -w '%{url_effective}' \
  https://github.com/Gwen0x4c3/manga-forge/releases/latest) &&
version=${release##*/} &&
curl -fL "https://raw.githubusercontent.com/Gwen0x4c3/manga-forge/$version/docker/compose.yml" -o compose.yml
```

### Specific release

Replace `vX.Y.Z` with a release tag that has Docker images. [All releases](https://github.com/Gwen0x4c3/manga-forge/releases)

```sh
version=vX.Y.Z
curl -fL "https://raw.githubusercontent.com/Gwen0x4c3/manga-forge/$version/docker/compose.yml" -o compose.yml
```

### First startup

After the download succeeds, create `.env` once in the same shell session and start the app.

```sh
( umask 077; set -C; cat > .env <<EOF
MANGAFORGE_VERSION=$version
MYSQL_PASSWORD=$(openssl rand -hex 24)
S3_SECRET_KEY=$(openssl rand -hex 24)
APP_SECRET_KEY=$(openssl rand -hex 32)
EOF
)
docker compose up -d --wait
```

Open `http://localhost:5173` and configure your model providers in the Model Hub. Set `MANGAFORGE_PORT` in `.env` to select a different local port. The container includes FFmpeg and CJK fonts. Providers that invoke local CLIs such as Codex and Antigravity require their binaries and sign-in credentials inside the container environment. HTTP model providers can be configured in the browser.

The workbench binds to localhost. When running it on a remote Linux server, connect through an SSH tunnel such as `ssh -N -L 5173:127.0.0.1:5173 user@server` and open the same URL on your computer. For shared access, put the app behind an authenticated HTTPS reverse proxy.

## Upgrade

Back up `.env` and the named volumes before an upgrade. Download `compose.yml` from the new release, change only `MANGAFORGE_VERSION` in `.env`, then run the following commands. Compose applies the database migrations before restarting the app.

```sh
docker compose pull
docker compose up -d --wait
```

The MySQL, RustFS and Qdrant volumes store the project database, files and vector index. Keep `APP_SECRET_KEY` with your backup to retain access to stored provider credentials.

## Publish a release

The [Docker images workflow](../.github/workflows/docker.yml) tests each architecture and publishes the API and web images under the GitHub release tag. On the first publication, a package administrator sets both packages to **Public** in GitHub Package settings so users can pull anonymously. [GitHub Package visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#configuring-visibility-of-packages-for-your-personal-account)
