"""Document service settings."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr, field_validator
from tenderhub_common.config import CommonSettings, backend_path

SCHEMA = "document"


class Settings(CommonSettings):
    storage_backend: Literal["local", "s3"] = "local"
    local_storage_dir: Path = Path("data/uploads")
    document_url_secret: SecretStr | None = None
    url_ttl_seconds: int = 600

    s3_bucket: str = ""
    s3_prefix: str = "tender-app/"
    aws_region: str = "us-east-1"

    @field_validator("local_storage_dir", mode="after")
    @classmethod
    def _resolve_dir(cls, value: Path) -> Path:
        return backend_path(value)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
