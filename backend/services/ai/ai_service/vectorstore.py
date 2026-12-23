"""Chroma collections with embeddings we compute ourselves.

Vectors from different embedding models never mix (Titan v2 has 1024 dimensions, nomic-embed-text 768), so each
logical collection is stored per model: `tenders__titan_v2`, `tenders__nomic`, ... Switching the embedder picks
the other set of collections and leaves the first intact. Each collection also records its provider and model;
a mismatch under the same name rebuilds it.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anyio
import chromadb
from chromadb.config import Settings as ChromaSettings

from .providers.base import EmbeddingProvider

log = logging.getLogger("ai.vectors")
KNOWN_SLUGS = {"amazon.titan-embed-text-v2:0": "titan_v2", "nomic-embed-text": "nomic", "hash-256": "fake"}


def embedding_slug(model: str) -> str:
    """A short, Chroma-safe name for an embedding model."""
    model = model.removesuffix(":latest")
    return KNOWN_SLUGS.get(model) or re.sub(r"[^a-z0-9]+", "_", model.lower()).strip("_")[:40] or "default"


@dataclass(frozen=True, slots=True)
class Hit:
    id: str
    text: str
    metadata: dict[str, Any]
    score: float


def clean_metadata(meta: dict[str, Any]) -> dict[str, str | int | float | bool]:
    """Chroma accepts only scalar, non-null metadata values."""
    out: dict[str, str | int | float | bool] = {}
    for key, value in meta.items():
        if value is None:
            continue
        if isinstance(value, (bool, int, float, str)):
            out[key] = value
        elif isinstance(value, (list, tuple)):
            out[key] = ",".join(str(v) for v in value)
        else:
            out[key] = str(value)
    return out


class VectorStore:
    def __init__(self, path: Path, embedder: EmbeddingProvider) -> None:
        path.mkdir(parents=True, exist_ok=True)
        self.client = chromadb.PersistentClient(path=str(path), settings=ChromaSettings(anonymized_telemetry=False))
        self._collections: dict[str, Any] = {}
        self.embedder = embedder

    def set_embedder(self, embedder: EmbeddingProvider) -> None:
        self.embedder = embedder
        self._collections = {}

    def collection_name(self, name: str) -> str:
        return f"{name}__{embedding_slug(self.embedder.model)}"

    def _get(self, name: str) -> Any:
        physical = self.collection_name(name)
        if physical in self._collections:
            return self._collections[physical]
        wanted = {"embedding_provider": self.embedder.name, "embedding_model": self.embedder.model}
        collection = self.client.get_or_create_collection(
            physical, metadata=wanted | {"hnsw:space": "cosine"}, embedding_function=None
        )
        meta = collection.metadata or {}
        if any(meta.get(k) != v for k, v in wanted.items()):
            log.warning("collection %s was built with another embedding model; rebuilding", physical)
            self.client.delete_collection(physical)
            collection = self.client.create_collection(
                physical, metadata=wanted | {"hnsw:space": "cosine"}, embedding_function=None
            )
        self._collections[physical] = collection
        return collection

    def _bound(self, name: str) -> tuple[EmbeddingProvider, Any]:
        """The embedder and its collection, taken together so a concurrent switch cannot mix them."""
        embedder = self.embedder
        return embedder, self._get(name)

    async def upsert(self, name: str, ids: list[str], texts: list[str], metadatas: list[dict[str, Any]]) -> None:
        if not ids:
            return
        embedder, collection = self._bound(name)
        embeddings = await embedder.embed(texts)
        await anyio.to_thread.run_sync(
            lambda: collection.upsert(
                ids=ids,
                documents=texts,
                embeddings=embeddings,
                metadatas=[clean_metadata(m) for m in metadatas],
            )
        )

    async def query(self, name: str, text: str, n: int, where: dict[str, Any] | None = None) -> list[Hit]:
        [hits] = await self.query_many(text, [(name, n, where)])
        return hits

    async def query_many(self, text: str, requests: list[tuple[str, int, dict[str, Any] | None]]) -> list[list[Hit]]:
        """Embed the text once and search several collections with it: one embedding call per question."""
        embedder = self.embedder
        collections = [self._get(name) for name, _, _ in requests]
        if self.embedder is not embedder:
            raise RuntimeError("the embedding model changed during the search")
        counts = [int(await anyio.to_thread.run_sync(c.count)) for c in collections]
        if not any(counts):
            return [[] for _ in requests]
        [embedding] = await embedder.embed([text])
        results: list[list[Hit]] = []
        for (_, n, where), collection, count in zip(requests, collections, counts, strict=True):
            results.append(await self._search(collection, embedding, n, where) if count else [])
        return results

    async def _search(self, collection: Any, embedding: list[float], n: int, where: dict[str, Any] | None) -> list[Hit]:
        result = await anyio.to_thread.run_sync(
            lambda: collection.query(
                query_embeddings=[embedding],
                n_results=n,
                where=where or None,
                include=["documents", "metadatas", "distances"],
            )
        )
        hits = []
        for i, doc_id in enumerate(result["ids"][0]):
            distance = result["distances"][0][i] if result.get("distances") else 1.0
            hits.append(
                Hit(doc_id, result["documents"][0][i] or "", dict(result["metadatas"][0][i] or {}), 1.0 - distance)
            )
        return hits

    async def delete(self, name: str, *, ids: list[str] | None = None, where: dict[str, Any] | None = None) -> None:
        collection = self._get(name)
        await anyio.to_thread.run_sync(lambda: collection.delete(ids=ids, where=where))

    async def count(self, name: str, where: dict[str, Any] | None = None) -> int:
        collection = self._get(name)
        if where is None:
            return int(await anyio.to_thread.run_sync(collection.count))
        found = await anyio.to_thread.run_sync(lambda: collection.get(where=where, include=[]))
        return len(found["ids"])

    async def get(self, name: str, ids: list[str]) -> list[Hit]:
        collection = self._get(name)
        found = await anyio.to_thread.run_sync(lambda: collection.get(ids=ids, include=["documents", "metadatas"]))
        return [
            Hit(i, found["documents"][n] or "", dict(found["metadatas"][n] or {}), 1.0)
            for n, i in enumerate(found["ids"])
        ]
