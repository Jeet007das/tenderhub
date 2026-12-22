from identity_service.config import get_settings
from identity_service.models import SCHEMA, Base
from tenderhub_common.migrations import run_alembic

run_alembic(Base.metadata, SCHEMA, get_settings().database_url)
