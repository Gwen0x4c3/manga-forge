from pathlib import Path

from pydantic_settings import BaseSettings

_REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    MYSQL_HOST: str = "localhost"
    MYSQL_PORT: int = 3306
    MYSQL_USER: str = "mangaforge"
    MYSQL_PASSWORD: str = "mangaforge"
    MYSQL_DATABASE: str = "mangaforge"

    REDIS_URL: str = "redis://localhost:6379/0"

    QDRANT_URL: str = "http://localhost:6333"
    QDRANT_COLLECTION: str = "mangaforge"

    MINIO_ENDPOINT: str = "localhost:9000"
    MINIO_ACCESS_KEY: str = "minioadmin"
    MINIO_SECRET_KEY: str = "minioadmin"
    MINIO_BUCKET: str = "mangaforge"
    MINIO_SECURE: bool = False

    LLM_BACKEND: str = "openai"
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o"
    OPENAI_MAX_TOKENS: int = 16384
    OPENAI_EMBEDDING_MODEL: str = "text-embedding-3-small"
    OPENAI_BASE_URL: str | None = None
    DEFAULT_CONTEXT_PROFILE: str = "quality"  # quality (200K+) | balanced (128K) | cost (32K)
    MAX_CONTEXT_TOKENS: int | None = None
    APP_SECRET_KEY: str = ""
    QDRANT_API_KEY: str = ""

    IMAGE_BACKEND: str = "openai"
    IMAGE_MODEL: str = "gpt-image-1"
    IMAGE_API_KEY: str = ""
    IMAGE_API_URL: str = ""
    IMAGE_DEFAULT_SIZE: str = "1024x1024"
    GEMINI_API_KEY: str = ""
    AGY_CLI_BIN: str = "agy"
    AGY_BRIDGE_DIR: str = ""
    CODEX_IMAGEGEN_ALLOWED_COMMANDS: list[str] = []
    CODEX_IMAGEGEN_HTTPS_PROXY: str = ""
    COMFYUI_URL: str = "http://localhost:8188"
    COMFYUI_WORKFLOW_PATH: str = ""

    CELERY_BROKER_URL: str = "redis://localhost:6379/1"
    CELERY_RESULT_BACKEND: str = "redis://localhost:6379/2"
    MANGADEX_REQUEST_INTERVAL_MS: int = 300
    MANGADEX_PAGE_DELAY_MS: int = 200

    CORS_ORIGINS: list[str] = ["http://localhost:5173", "http://localhost:3000"]

    @property
    def mysql_dsn(self) -> str:
        return f"mysql+aiomysql://{self.MYSQL_USER}:{self.MYSQL_PASSWORD}@{self.MYSQL_HOST}:{self.MYSQL_PORT}/{self.MYSQL_DATABASE}"

    @property
    def mysql_sync_dsn(self) -> str:
        return f"mysql+pymysql://{self.MYSQL_USER}:{self.MYSQL_PASSWORD}@{self.MYSQL_HOST}:{self.MYSQL_PORT}/{self.MYSQL_DATABASE}"

    model_config = {
        "env_file": (str(_REPO_ROOT / ".env"), ".env"),
        "env_file_encoding": "utf-8",
        "extra": "ignore",
    }


settings = Settings()
