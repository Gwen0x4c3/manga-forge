FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/home/mangaforge
WORKDIR /opt/mangaforge

RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --create-home mangaforge \
    && install -d -o mangaforge -g mangaforge logs

COPY LICENSE ./
COPY apps/api/pyproject.toml apps/api/alembic.ini ./apps/api/
COPY apps/api/app ./apps/api/app
COPY apps/api/alembic ./apps/api/alembic
COPY workers ./workers
RUN pip install --no-cache-dir -e ./apps/api
RUN install -d -m 0700 -o mangaforge -g mangaforge /home/mangaforge/.codex
ENV MANGAFORGE_IN_CONTAINER=1

USER mangaforge
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
