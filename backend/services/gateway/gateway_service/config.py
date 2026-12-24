from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from tenderhub_common.config import BACKEND_DIR, CommonSettings


class Settings(CommonSettings):
    frontend_dist: Path = BACKEND_DIR.parent / "frontend" / "dist"
    cors_origins: list[str] = []
    rate_limit_auth_per_minute: int = 10
    rate_limit_ai_per_minute: int = 30
    # UI agent calls (start, resume, cancel): a run is several calls, but a person never needs more than this.
    rate_limit_agent_per_minute: int = 40
    rate_limit_default_per_minute: int = 600
    upstream_connect_timeout: float = 5.0
    upstream_read_timeout: float = 300.0  # chat streams can pause while tools run
    health_timeout: float = 3.0

    @property
    def allowed_origins(self) -> list[str]:
        return self.cors_origins or [self.app_base_url.rstrip("/")]

    def service_urls(self) -> dict[str, str]:
        return {
            "identity": self.identity_url,
            "tender": self.tender_url,
            "document": self.document_url,
            "ai": self.ai_url,
            "notification": self.notification_url,
            "mcp": self.mcp_url,
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
