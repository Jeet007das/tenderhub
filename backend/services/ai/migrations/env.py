from ai_service.config import get_settings
from ai_service.models import Base
from tenderhub_common.migrations import run_alembic

run_alembic(Base.metadata, "ai", get_settings().database_url)
