"""Document service: uploads to S3 or local disk, access checks and signed download URLs."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from tenderhub_common.app import create_service_app
from tenderhub_common.http import ServiceClient

from .config import get_settings
from .routers import documents, internal
from .storage import LocalStorage, build_storage, url_signer

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    state = app.state
    if getattr(state, "storage", None) is None:
        state.storage = build_storage(settings)
    if getattr(state, "signer", None) is None:
        state.signer = url_signer(settings)
    owned: ServiceClient | None = None
    if getattr(state, "tender", None) is None:
        owned = state.tender = ServiceClient(
            "tender", settings.tender_url, settings.internal_service_token.get_secret_value()
        )
    try:
        yield
    finally:
        if owned is not None:
            await owned.aclose()


async def _storage_ready(app: FastAPI) -> bool:
    storage = app.state.storage
    if isinstance(storage, LocalStorage):
        storage.root.mkdir(parents=True, exist_ok=True)
        return storage.root.is_dir()
    return True


app = create_service_app(
    name="document",
    settings=settings,
    description="Uploads, access control and signed download URLs for TenderHub documents.",
    lifespan=lifespan,
    readiness={"storage": _storage_ready},
)
app.include_router(documents.router)
app.include_router(internal.router)
