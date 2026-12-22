from __future__ import annotations

from functools import lru_cache

from tenderhub_common.config import CommonSettings


class Settings(CommonSettings):
    seed_demo: bool = True
    # How often published tenders past their deadline are closed; 0 turns the loop off (tests).
    close_loop_seconds: int = 60


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
