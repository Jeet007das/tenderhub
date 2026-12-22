from mcp_service.config import get_settings
from mcp_service.models import Base
from tenderhub_common.migrations import run_alembic

run_alembic(Base.metadata, "mcp", get_settings().database_url)
