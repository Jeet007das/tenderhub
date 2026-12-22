"""Index lifecycle shared by startup and the admin re-index: choosing the embedder and rebuilding the index."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Coroutine
from typing import Any

from .indexing import Indexer

log = logging.getLogger("ai.runtime")


def spawn(state: Any, job: Coroutine[Any, Any, Any]) -> asyncio.Task[Any]:
    """Run a background job the lifespan cancels on shutdown."""
    task = asyncio.create_task(job)
    state.background.add(task)
    task.add_done_callback(state.background.discard)
    return task


async def choose_embedder(state: Any) -> bool:
    """Probe the embedding providers and install the winner. Returns True when the embedder changed."""
    candidate = await state.hub.probe_embedder()
    vectors = getattr(state, "vectors", None)
    current = vectors.embedder if vectors is not None else None
    if current is not None and (candidate.name, candidate.model) == (current.name, current.model):
        if candidate is not current and (close := getattr(candidate, "aclose", None)) is not None:
            await close()
        return False
    state.hub.set_embedder(candidate)
    if vectors is not None:
        vectors.set_embedder(candidate)  # the previous model's collections stay on disk, untouched
        if current is not None:
            state.hub.retire(current)
        log.warning("embedding model switched to %s/%s; rebuilding the index", candidate.name, candidate.model)
    return True


async def build_index(indexer: Indexer, *, seed: bool, tenders: bool, documents: bool, force: bool = False) -> None:
    """Fill the active collections: built-in knowledge, then tenders and uploads when empty (or when forced)."""
    try:
        if seed:
            await indexer.seed_knowledge()
        if tenders and (force or await indexer.vectors.count("tenders") == 0):
            await indexer.reindex_all()
        if documents and (force or await indexer.vectors.count("documents") == 0):
            await indexer.reingest_documents()
    except Exception as exc:  # the service stays up; an admin can re-index later
        log.warning("indexing failed: %s", type(exc).__name__)
