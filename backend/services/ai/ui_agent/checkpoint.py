"""Where paused runs wait: LangGraph checkpoints in Postgres (schema `uiagent_checkpoints`), so a run waiting for an
approval survives a restart and any service replica can resume it. Tests and single-process demos use memory.

A finished run's checkpoints are deleted (the ledger keeps the record), so these tables only hold live runs.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

SCHEMA = "uiagent_checkpoints"


def psycopg_url(sqlalchemy_url: str) -> str:
    """postgresql+asyncpg://… → postgresql://… (psycopg's form)."""
    scheme, sep, rest = sqlalchemy_url.partition("://")
    return f"{scheme.split('+', 1)[0]}{sep}{rest}" if sep else sqlalchemy_url


@asynccontextmanager
async def open_checkpointer(database_url: str | None, *, max_size: int = 10) -> AsyncGenerator[Any]:
    if not database_url:
        from langgraph.checkpoint.memory import InMemorySaver

        yield InMemorySaver()
        return
    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg import AsyncConnection
    from psycopg.rows import dict_row
    from psycopg_pool import AsyncConnectionPool

    url = psycopg_url(database_url)
    async with await AsyncConnection.connect(url, autocommit=True) as conn:
        await conn.execute(f'CREATE SCHEMA IF NOT EXISTS "{SCHEMA}"')
    pool = AsyncConnectionPool(
        url,
        min_size=1,
        max_size=max_size,
        open=False,
        kwargs={
            "autocommit": True,
            "prepare_threshold": 0,
            "row_factory": dict_row,
            "options": f"-c search_path={SCHEMA}",
        },
    )
    await pool.open()
    try:
        saver = AsyncPostgresSaver(pool)  # type: ignore[arg-type]
        await saver.setup()
        yield saver
    finally:
        await pool.close()
