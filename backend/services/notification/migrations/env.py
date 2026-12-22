from notification_service.config import SCHEMA, get_settings
from notification_service.models import Base
from tenderhub_common.migrations import run_alembic

run_alembic(Base.metadata, SCHEMA, get_settings().database_url)
