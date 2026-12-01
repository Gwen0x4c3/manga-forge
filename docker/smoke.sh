#!/usr/bin/env bash
set -euo pipefail

version=${1:?Pass the local image tag}
compose_file="$(dirname "${BASH_SOURCE[0]}")/compose.yml"
test_dir=$(mktemp -d)
project="mangaforge-smoke-$(openssl rand -hex 6)"
compose=(docker compose --project-name "$project")

cp "$compose_file" "$test_dir/compose.yml"
cd "$test_dir"
umask 077
cat > .env <<EOF
MANGAFORGE_VERSION=$version
MANGAFORGE_PORT=0
MYSQL_PASSWORD=$(openssl rand -hex 24)
S3_SECRET_KEY=$(openssl rand -hex 24)
APP_SECRET_KEY=$(openssl rand -hex 32)
EOF

cleanup() {
    status=$?
    if (( status != 0 )); then
        "${compose[@]}" logs --no-color || true
    fi
    "${compose[@]}" down --volumes --timeout 5
    rm -rf -- "$test_dir"
}
trap cleanup EXIT

"${compose[@]}" up -d --wait --wait-timeout 180
site="http://$("${compose[@]}" port web 80)"
curl --fail --silent --show-error "$site/health" >/dev/null
curl --fail --silent --show-error "$site/projects" | grep -F '<title>MangaForge'
curl --fail --silent --show-error "$site/api/v1/projects" | python3 -c \
    'import json, sys; assert json.load(sys.stdin)["code"] == 200'

printf 'MangaForge storage smoke test\n' > fixture.txt
key=$(curl --fail --silent --show-error -F 'file=@fixture.txt' "$site/api/v1/storage/upload" | \
    python3 -c 'import json, sys; print(json.load(sys.stdin)["data"]["object_key"])')
curl --fail --silent --show-error "$site/api/v1/storage/file/$key" | cmp fixture.txt -

"${compose[@]}" exec -T worker celery -A workers.celery_app inspect ping --timeout 10
