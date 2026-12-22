from __future__ import annotations

from functools import lru_cache

from tenderhub_common.config import CommonSettings


class Settings(CommonSettings):
    tool_call_timeout_seconds: float = 20.0
    pat_cache_seconds: float = 60.0
    registry_cache_seconds: float = 5.0
    max_tool_result_chars: int = 20_000
    mcp_allowed_hosts: list[str] = ["127.0.0.1:*", "localhost:*", "[::1]:*"]
    mcp_allowed_origins: list[str] = ["http://127.0.0.1:*", "http://localhost:*", "http://[::1]:*"]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
