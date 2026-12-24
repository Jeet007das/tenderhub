from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from tenderhub_common.config import CommonSettings, backend_path


class Settings(CommonSettings):
    jwt_private_key_path: Path = Path(".keys/jwt_private.pem")
    access_token_ttl_seconds: int = 900
    api_token_exchange_ttl_seconds: int = 300
    refresh_token_ttl_days: int = 14
    # Sign out after this long without activity (0: never). The app warns first and signs out itself; the server
    # also refuses a refresh token that went unused this long (a closed tab or a sleeping computer).
    session_idle_minutes: int = 60
    refresh_reuse_grace_seconds: int = 20
    refresh_cookie_name: str = "th_refresh"
    refresh_cookie_path: str = "/api/auth"

    super_admin_email: str = "bishwajeet.b.das@gmail.com"
    require_email_verification: bool = True
    seed_demo: bool | None = None  # default: on outside prod

    invitation_ttl_hours: int = 168
    verify_token_ttl_hours: int = 48
    reset_token_ttl_minutes: int = 60

    max_failed_logins: int = 5
    lockout_seconds: int = 900
    max_api_tokens_per_user: int = 10

    argon2_time_cost: int = 3
    argon2_memory_cost: int = 65536
    argon2_parallelism: int = 4

    @field_validator("jwt_private_key_path", mode="after")
    @classmethod
    def _resolve_private(cls, value: Path) -> Path:
        return backend_path(value)

    @property
    def demo_enabled(self) -> bool:
        return self.seed_demo if self.seed_demo is not None else self.app_env != "prod"

    @property
    def super_admin_email_normalized(self) -> str:
        return self.super_admin_email.strip().lower()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
