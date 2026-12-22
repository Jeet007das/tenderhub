"""Shared Alembic env: each service keeps its tables and its version table in its own schema.

In a service's migrations/env.py:
    from tenderhub_common.migrations import run_alembic
    from identity_service.models import Base
    from identity_service.config import get_settings
    run_alembic(Base.metadata, "identity", get_settings().database_url)
"""

from __future__ import annotations

import asyncio
from typing import Any

from alembic import context
from sqlalchemy import MetaData, pool, text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine

from .db import EXTENSIONS


def _include_name(schema: str):  # type: ignore[no-untyped-def]
    def include(name: str | None, type_: str, parent_names: dict[str, Any]) -> bool:
        if type_ == "schema":
            return name == schema
        return True

    return include


def _do_run(connection: Connection, metadata: MetaData, schema: str) -> None:
    context.configure(
        connection=connection,
        target_metadata=metadata,
        version_table_schema=schema,
        include_schemas=True,
        include_name=_include_name(schema),
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def _run_async(metadata: MetaData, schema: str, url: str) -> None:
    engine = create_async_engine(url, poolclass=pool.NullPool)
    async with engine.begin() as conn:
        for ext in EXTENSIONS:
            await conn.execute(text(f'CREATE EXTENSION IF NOT EXISTS "{ext}"'))
        await conn.execute(text(f'CREATE SCHEMA IF NOT EXISTS "{schema}"'))
    async with engine.connect() as conn:
        await conn.run_sync(_do_run, metadata, schema)
        await conn.commit()
    await engine.dispose()


def run_alembic(metadata: MetaData, schema: str, url: str) -> None:
    if context.is_offline_mode():
        context.configure(url=url, target_metadata=metadata, version_table_schema=schema, literal_binds=True)
        with context.begin_transaction():
            context.run_migrations()
        return
    asyncio.run(_run_async(metadata, schema, url))
