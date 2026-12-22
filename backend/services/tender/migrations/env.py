"""Alembic env for the tender service: tables and version table live in schema "tender"."""

from tender_service.config import get_settings
from tender_service.models import Base
from tenderhub_common.migrations import run_alembic

run_alembic(Base.metadata, "tender", get_settings().database_url)
