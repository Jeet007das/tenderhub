"""Admin-controlled AI settings (one row), merged with the models this deployment can actually reach."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from .models import AISettings
from .providers import ModelInfo
from .providers.health import Status


@dataclass(slots=True)
class EffectiveSettings:
    default_model_key: str | None
    enabled_model_keys: list[str]
    temperature: float = 0.2
    max_tokens: int = 1200
    top_k: int = 4
    allow_general_questions: bool = True
    system_prompt_extra: str = ""
    models: dict[str, ModelInfo] = field(default_factory=dict)

    def model(self, key: str | None) -> ModelInfo | None:
        wanted = key or self.default_model_key
        if wanted in self.enabled_model_keys:
            return self.models[wanted]
        if self.default_model_key in self.enabled_model_keys:
            return self.models[self.default_model_key]
        return self.models[self.enabled_model_keys[0]] if self.enabled_model_keys else None

    def public(self, status: Callable[[ModelInfo], Status] | None = None) -> dict[str, Any]:
        return {
            "default_model_key": self.default_model_key,
            "enabled_model_keys": self.enabled_model_keys,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
            "top_k": self.top_k,
            "allow_general_questions": self.allow_general_questions,
            "system_prompt_extra": self.system_prompt_extra,
            "available_models": [
                m.public(self.default_model_key, status(m) if status else "ok") for m in self.models.values()
            ],
        }


async def load_settings(session: AsyncSession, models: dict[str, ModelInfo]) -> EffectiveSettings:
    row = await session.get(AISettings, 1)
    enabled = [k for k in (row.enabled_model_keys if row and row.enabled_model_keys else models) if k in models]
    if not enabled:
        enabled = list(models)
    default = row.default_model_key if row and row.default_model_key in enabled else (enabled[0] if enabled else None)
    if row is None:
        return EffectiveSettings(default, enabled, models=models)
    return EffectiveSettings(
        default,
        enabled,
        temperature=row.temperature,
        max_tokens=row.max_tokens,
        top_k=row.top_k,
        allow_general_questions=row.allow_general_questions,
        system_prompt_extra=row.system_prompt_extra or "",
        models=models,
    )
