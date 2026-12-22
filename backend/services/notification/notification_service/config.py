"""Notification service settings."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import SecretStr
from tenderhub_common.config import CommonSettings

SCHEMA = "notify"


class Settings(CommonSettings):
    email_mode: Literal["smtp", "console"] = "console"
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: SecretStr = SecretStr("")
    email_from: str = ""
    email_from_name: str = "TenderHub"
    smtp_timeout_seconds: float = 20.0

    consumer_enabled: bool = True
    scheduler_enabled: bool = True
    scheduler_interval_seconds: int = 600


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
