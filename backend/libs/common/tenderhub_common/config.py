"""Settings shared by every service. Values come from backend/.env, then the environment."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[3]
ENV_FILE = BACKEND_DIR / ".env"
DEV_INTERNAL_TOKEN = "dev-internal-token-change-me"  # noqa: S105 - placeholder, refused in prod


def backend_path(value: Path) -> Path:
    """Resolve a relative path against the backend directory."""
    return value if value.is_absolute() else BACKEND_DIR / value


class CommonSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    app_env: Literal["dev", "test", "prod"] = "dev"
    app_name: str = "TenderHub"
    app_base_url: str = "http://localhost:5173"
    log_level: str = "INFO"

    database_url: str = "postgresql+asyncpg://localhost:5432/tenderhub"
    redis_url: str = "redis://localhost:6379/1"
    internal_service_token: SecretStr = SecretStr(DEV_INTERNAL_TOKEN)

    jwt_public_key_path: Path = Path(".keys/jwt_public.pem")
    jwt_issuer: str = "tenderhub-identity"
    jwt_audience: str = "tenderhub"

    gateway_url: str = "http://127.0.0.1:9000"
    identity_url: str = "http://127.0.0.1:9001"
    tender_url: str = "http://127.0.0.1:9002"
    document_url: str = "http://127.0.0.1:9003"
    ai_url: str = "http://127.0.0.1:9004"
    notification_url: str = "http://127.0.0.1:9005"
    mcp_url: str = "http://127.0.0.1:9006"

    @field_validator("jwt_public_key_path", mode="after")
    @classmethod
    def _resolve_key(cls, value: Path) -> Path:
        return backend_path(value)

    @model_validator(mode="after")
    def _refuse_dev_secrets_in_prod(self) -> CommonSettings:
        if self.app_env == "prod" and self.internal_service_token.get_secret_value() == DEV_INTERNAL_TOKEN:
            raise ValueError("INTERNAL_SERVICE_TOKEN must be set in prod")
        return self
