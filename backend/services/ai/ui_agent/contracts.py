"""What a UI sends to the agent and gets back (docs/UI_AGENT_CONTRACT.md). Everything a client sends is untrusted:
sizes are capped here, and nothing in it can grant a permission or change an action's risk."""

from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

ActionName = Literal["navigate", "fill_form", "press", "click", "read_view", "highlight"]
APP_ACTIONS: tuple[str, ...] = ("navigate", "fill_form", "press", "click", "read_view", "highlight")


class _In(BaseModel):
    model_config = ConfigDict(extra="ignore")


class Option(_In):
    value: str = Field(max_length=200)
    label: str = Field(default="", max_length=200)


class FieldSpec(_In):
    name: str = Field(max_length=80)
    label: str = Field(default="", max_length=200)
    type: str = Field(default="string", max_length=20)
    required: bool = False
    options: list[Option] | None = Field(default=None, max_length=80)
    options_source: str | None = Field(default=None, max_length=60)
    depends_on: str | None = Field(default=None, max_length=80)
    step: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=400)


class FormSpec(_In):
    id: str = Field(max_length=80)
    title: str = Field(default="", max_length=200)
    route_ids: list[str] = Field(default_factory=list, max_length=20)
    fields: list[FieldSpec] = Field(default_factory=list, max_length=150)
    notes: str | None = Field(default=None, max_length=1500)


class RouteSpec(_In):
    id: str = Field(max_length=120)
    path: str = Field(max_length=200)
    title: str = Field(default="", max_length=200)
    description: str | None = Field(default=None, max_length=500)
    query: dict[str, str] | None = None


class ActionSpec(_In):
    id: str = Field(max_length=80)
    label: str = Field(default="", max_length=200)
    route_ids: list[str] = Field(default_factory=list, max_length=20)
    description: str | None = Field(default=None, max_length=400)
    args: dict[str, str] | None = None


class AppManifest(_In):
    app: str = Field(default="app", max_length=60)
    routes: list[RouteSpec] = Field(default_factory=list, max_length=250)
    forms: list[FormSpec] = Field(default_factory=list, max_length=30)
    actions: list[ActionSpec] = Field(default_factory=list, max_length=120)


class FormState(_In):
    id: str = Field(max_length=80)
    values: dict[str, Any] = Field(default_factory=dict)
    errors: dict[str, str] = Field(default_factory=dict)
    dirty: bool = False
    step: str | None = Field(default=None, max_length=60)


class Control(_In):
    """A visible button, tab, link, switch or menu item the agent can click by name."""

    role: str = Field(default="button", max_length=30)
    name: str = Field(max_length=120)
    state: str | None = Field(default=None, max_length=20)
    href: str | None = Field(default=None, max_length=300)
    count: int | None = Field(default=None, ge=1, le=100)


class PageState(_In):
    path: str = Field(default="/", max_length=1000)
    route_id: str | None = Field(default=None, max_length=120)
    title: str = Field(default="", max_length=200)
    forms: list[FormState] = Field(default_factory=list, max_length=10)
    actions: list[str] = Field(default_factory=list, max_length=60)
    data: dict[str, Any] | None = None
    controls: list[Control] = Field(default_factory=list, max_length=60)
    # What the page shows is wrong (field errors, error alerts and toasts, failed requests, error pages).
    problems: dict[str, Any] | None = None


class RunIn(_In):
    chat_id: uuid.UUID | None = None
    message: str = Field(min_length=1, max_length=4000)
    tab_id: str = Field(min_length=8, max_length=64)
    model_key: str | None = Field(default=None, max_length=60)
    page: PageState = Field(default_factory=PageState)
    app: AppManifest = Field(default_factory=AppManifest)
    mode: Literal["app"] = "app"


class ResumeIn(_In):
    tab_id: str = Field(min_length=8, max_length=64)
    interrupt_id: str = Field(max_length=80)
    kind: Literal["action_result", "approval", "answer"]
    result: dict[str, Any] | None = None
    decision: Literal["approve", "reject"] | None = None
    values: dict[str, Any] | None = None
    text: str | None = Field(default=None, max_length=4000)


class CancelIn(_In):
    tab_id: str = Field(min_length=8, max_length=64)


class SessionIn(_In):
    tab_id: str = Field(min_length=8, max_length=64)
    proof: str = Field(min_length=10, max_length=4000)


class BlockIn(_In):
    blocked: bool
    reason: str | None = Field(default=None, max_length=300)


# ---- out ----------------------------------------------------------------------------------------------------------
class Cost(BaseModel):
    usd: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    models: list[str] = Field(default_factory=list)


class StepOut(BaseModel):
    seq: int
    kind: str
    name: str
    label: str
    detail: dict[str, Any]
    ok: bool | None
    duration_ms: int | None
    at: Any


class RunOut(BaseModel):
    id: uuid.UUID
    chat_id: uuid.UUID
    user_id: uuid.UUID
    user_email: str
    session_id: uuid.UUID | None
    tab_id: str
    message: str
    status: str
    plan: dict[str, Any] | None
    answer: str
    cost: Cost
    models: dict[str, str]
    error_code: str | None
    started_at: Any
    finished_at: Any | None
    steps: list[StepOut] | None = None


class SessionOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    user_email: str
    sid: str | None
    tab_id: str
    verified_at: Any | None
    last_seen_at: Any
    ended_at: Any | None
    end_reason: str | None
    runs: int
    cost_usd: float
    user_agent: str | None
