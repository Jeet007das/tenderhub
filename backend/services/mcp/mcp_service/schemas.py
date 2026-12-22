from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ToolOut(BaseModel):
    id: str | None
    name: str
    title: str
    description: str
    source: str
    input_schema: dict[str, Any]
    read_only: bool
    enabled: bool
    required_permission: str | None
    service: str | None
    method: str | None
    path_template: str | None
    query_params: list[str]
    created_by_email: str | None = None
    updated_at: datetime | None = None


class ToolIn(BaseModel):
    name: str
    title: str
    description: str
    input_schema: dict[str, Any] = Field(default_factory=lambda: {"type": "object", "properties": {}})
    service: str
    method: str = "GET"
    path_template: str
    query_params: list[str] = Field(default_factory=list)
    required_permission: str | None = None
    enabled: bool = True


class ToolPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    input_schema: dict[str, Any] | None = None
    service: str | None = None
    method: str | None = None
    path_template: str | None = None
    query_params: list[str] | None = None
    required_permission: str | None = None
    enabled: bool | None = None


class EnabledIn(BaseModel):
    enabled: bool


class TestIn(BaseModel):
    arguments: dict[str, Any] = Field(default_factory=dict)


class TestOut(BaseModel):
    ok: bool
    result: Any
    duration_ms: int


class ImportIn(BaseModel):
    tools: list[dict[str, Any]] = Field(max_length=100)


class ImportOut(BaseModel):
    created: int
    updated: int
    errors: list[dict[str, str]]


class ConnectionInfo(BaseModel):
    mcp_url: str
    claude_desktop_config: dict[str, Any]
    claude_code_command: str
