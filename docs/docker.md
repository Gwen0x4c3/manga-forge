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

## Codex ImageGen

The API checks the selected Codex launch command. Both the API and the worker draw images, so both need the executable and a writable ChatGPT sign-in directory. The optional Compose file mounts the CLI read-only and shares a private Docker volume for sign-in and image output.

1. In your deployment directory, download the overlay from the same MangaForge tag as your images.

   ```sh
   version=$(sed -n 's/^MANGAFORGE_VERSION=//p' .env)
   curl -fL "https://raw.githubusercontent.com/Gwen0x4c3/manga-forge/$version/docker/compose.codex.yml" -o compose.codex.yml
   ```

2. Place an executable Linux Codex binary at `./codex`. If you already have the standalone Linux binary for the container architecture, set `CODEX_LINUX_BINARY` to its absolute path in `.env`. On Docker Desktop, use the **Linux** build even when the host runs macOS. To download a binary, select the archive for the architecture printed by the first command and rename the extracted executable to `codex`. [Official Codex binaries](https://github.com/openai/codex/releases/latest)

   ```sh
   docker compose run --rm --no-deps -T api uname -m
   # x86_64 → codex-x86_64-unknown-linux-musl.tar.gz
   # aarch64 → codex-aarch64-unknown-linux-musl.tar.gz
   chmod 755 ./codex
   ```

3. On Linux or macOS, add `COMPOSE_FILE=compose.yml:compose.codex.yml` to the deployment's `.env` so upgrades keep the overlay. Start the services and sign in once. Open the device link in your browser, then check that the worker also sees the sign-in. [OpenAI’s headless sign-in guide](https://developers.openai.com/codex/auth#login-on-headless-devices)

   ```sh
   docker compose up -d --wait
   docker compose exec api codex login --device-auth
   docker compose exec worker codex login status
   ```

4. In **Model Hub → Codex ImageGen**, leave **Codex launch command** set to `codex`, check sign-in and save. The `codex_home` volume persists across container recreation and contains credentials.

**Using a proxy.** For a container deployment, set `CODEX_IMAGEGEN_HTTPS_PROXY` in `.env` to a proxy reachable from both containers and recreate the services. MangaForge passes it only to the Codex subprocess. If the proxy runs on the Docker host, the overlay provides the name `host.docker.internal`. For device sign-in through the same proxy, run the following command.

```sh
docker compose exec api sh -c 'export HTTPS_PROXY="$CODEX_IMAGEGEN_HTTPS_PROXY"; exec codex login --device-auth'
```

For a native deployment, you can enter `agent-run --proxy codex` directly in the Model Hub if the launcher is installed for the API and worker. The same command works in containers if you install the launcher and its dependencies in both. MangaForge appends the login or drawing arguments itself.

Register additional launchers with `CODEX_IMAGEGEN_ALLOWED_COMMANDS`, a JSON list such as `["/opt/tools/codex-proxy"]`. Restart the API and worker after changing the list. The Model Hub displays the registered commands, so keep any proxy credentials in the deployment environment.

## Upgrade

Back up `.env` and the named volumes before an upgrade. Download `compose.yml` from the new release, change only `MANGAFORGE_VERSION` in `.env`, then run the following commands. Compose applies the database migrations before restarting the app.

```sh
docker compose pull
docker compose up -d --wait
```

The MySQL, RustFS and Qdrant volumes store the project database, files and vector index. Keep `APP_SECRET_KEY` with your backup to retain access to stored provider credentials.

## Publish a release

The [Docker images workflow](../.github/workflows/docker.yml) tests each architecture and publishes the API and web images under the GitHub release tag. On the first publication, a package administrator sets both packages to **Public** in GitHub Package settings so users can pull anonymously. [GitHub Package visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#configuring-visibility-of-packages-for-your-personal-account)
