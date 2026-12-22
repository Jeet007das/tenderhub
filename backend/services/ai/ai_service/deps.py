from __future__ import annotations

from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from .settings_store import EffectiveSettings, load_settings


def state(request: Request) -> Any:
    return request.app.state


async def ai_settings(request: Request, session: AsyncSession) -> EffectiveSettings:
    return await load_settings(session, request.app.state.models)


def bearer(request: Request) -> str:
    return str(request.state.access_token)
