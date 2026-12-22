"""Tool Builder REST API (/mcp-tools; the gateway serves it at /api/mcp-tools)."""

from __future__ import annotations

import time
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.features import require_feature
from tenderhub_common.security import Principal, require_permissions

from ..auth import McpCaller
from ..builtin import BUILTIN_BY_NAME
from ..custom import SAMPLE_TEMPLATE, ToolDefinitionError, check_definition
from ..models import BuiltinOverride, CustomTool
from ..registry import ToolEntry, ToolRegistry
from ..schema_check import SchemaError
from ..schemas import ConnectionInfo, EnabledIn, ImportIn, ImportOut, TestIn, TestOut, ToolIn, ToolOut, ToolPatch

router = APIRouter(prefix="/mcp-tools", tags=["mcp-tools"])
Manager = Annotated[Principal, Depends(require_permissions("tools.manage"))]
_feature = [Depends(require_feature("tool_builder"))]


def _registry(request: Request) -> ToolRegistry:
    return request.app.state.registry  # type: ignore[no-any-return]


def _out_builtin(entry: ToolEntry) -> ToolOut:
    return ToolOut(
        id=None,
        name=entry.name,
        title=entry.title,
        description=entry.description,
        source="builtin",
        input_schema=entry.input_schema,
        read_only=entry.read_only,
        enabled=entry.enabled,
        required_permission=entry.permission,
        service="tender",
        method=None,
        path_template=None,
        query_params=[],
    )


def _out_custom(tool: CustomTool) -> ToolOut:
    return ToolOut(
        id=str(tool.id),
        name=tool.name,
        title=tool.title,
        description=tool.description,
        source="custom",
        input_schema=tool.input_schema,
        read_only=True,
        enabled=tool.enabled,
        required_permission=tool.required_permission,
        service=tool.service,
        method=tool.method,
        path_template=tool.path_template,
        query_params=list(tool.query_params or []),
        created_by_email=tool.created_by_email,
        updated_at=tool.updated_at,
    )


def _definition(data: dict[str, Any]) -> dict[str, Any]:
    try:
        return check_definition(data)
    except ToolDefinitionError as exc:
        raise AppError(422, "invalid_tool", str(exc)) from exc


@router.get("/connection-info", response_model=ConnectionInfo)
async def connection_info(
    request: Request,
    _: Annotated[Principal, Depends(require_permissions("mcp.use", "tools.manage", any_of=True))],
    __: Annotated[Principal, Depends(require_feature("mcp_access"))],
) -> ConnectionInfo:
    url = f"{request.app.state.settings.gateway_url.rstrip('/')}/mcp"
    return ConnectionInfo(
        mcp_url=url,
        claude_desktop_config={
            "mcpServers": {
                "tenderhub": {
                    "command": "npx",
                    "args": ["-y", "mcp-remote", url, "--header", "Authorization:${TENDERHUB_AUTH}"],
                    "env": {"TENDERHUB_AUTH": "Bearer <your th_pat_ token>"},
                }
            }
        },
        claude_code_command=(
            f'claude mcp add --transport http tenderhub {url} --header "Authorization: Bearer <your th_pat_ token>"'
        ),
    )


@router.get("/template", dependencies=_feature)
async def template(_: Manager) -> dict[str, Any]:
    return SAMPLE_TEMPLATE


@router.get("", response_model=list[ToolOut], dependencies=_feature)
async def list_tools(request: Request, session: DbSession, _: Manager) -> list[ToolOut]:
    entries = await _registry(request).all_tools()
    customs = {t.name: t for t in (await session.scalars(select(CustomTool))).all()}
    return [
        _out_builtin(e) if e.source == "builtin" else _out_custom(customs[e.name])
        for e in entries
        if e.source == "builtin" or e.name in customs
    ]


@router.post("", response_model=ToolOut, status_code=201, dependencies=_feature)
async def create_tool(body: ToolIn, request: Request, session: DbSession, principal: Manager) -> ToolOut:
    fields = _definition(body.model_dump())
    if await session.scalar(select(CustomTool.id).where(CustomTool.name == fields["name"])):
        raise AppError(409, "conflict", f"A tool named '{fields['name']}' already exists.")
    tool = CustomTool(**fields, created_by=principal.user_id, created_by_email=principal.email)
    session.add(tool)
    await session.commit()
    _registry(request).invalidate()
    await record_audit(
        request.app.state.bus,
        action="mcp_tool.created",
        entity_type="mcp_tool",
        entity_id=tool.name,
        summary=f"Created MCP tool {tool.name}",
        principal=principal,
        after=_audit_view(tool),
        request=request,
    )
    return _out_custom(tool)


@router.post("/import", response_model=ImportOut, dependencies=_feature)
async def import_tools(body: ImportIn, request: Request, session: DbSession, principal: Manager) -> ImportOut:
    created = updated = 0
    errors: list[dict[str, str]] = []
    for raw in body.tools:
        try:
            fields = check_definition(raw)
        except ToolDefinitionError as exc:
            errors.append({"name": str(raw.get("name", "?"))[:60], "message": str(exc)})
            continue
        tool = await session.scalar(select(CustomTool).where(CustomTool.name == fields["name"]))
        if tool is None:
            session.add(CustomTool(**fields, created_by=principal.user_id, created_by_email=principal.email))
            created += 1
        else:
            for key, value in fields.items():
                setattr(tool, key, value)
            tool.updated_by_email = principal.email
            updated += 1
    await session.commit()
    _registry(request).invalidate()
    await record_audit(
        request.app.state.bus,
        action="mcp_tool.imported",
        entity_type="mcp_tool",
        entity_id=None,
        summary=f"Imported MCP tools: {created} created, {updated} updated, {len(errors)} rejected",
        principal=principal,
        request=request,
    )
    return ImportOut(created=created, updated=updated, errors=errors)


@router.patch("/builtin/{name}", response_model=ToolOut, dependencies=_feature)
async def toggle_builtin(
    name: str, body: EnabledIn, request: Request, session: DbSession, principal: Manager
) -> ToolOut:
    if name not in BUILTIN_BY_NAME:
        raise not_found("Built-in tool")
    override = await session.get(BuiltinOverride, name)
    if override is None:
        override = BuiltinOverride(name=name)
        session.add(override)
    override.enabled = body.enabled
    override.updated_by_email = principal.email
    await session.commit()
    registry = _registry(request)
    registry.invalidate()
    await record_audit(
        request.app.state.bus,
        action="mcp_tool.toggled",
        entity_type="mcp_tool",
        entity_id=name,
        summary=f"{'Enabled' if body.enabled else 'Disabled'} built-in MCP tool {name}",
        principal=principal,
        after={"enabled": body.enabled},
        request=request,
    )
    entry = await registry.find(name)
    assert entry is not None
    return _out_builtin(entry)


async def _custom_or_404(session: DbSession, tool_id: uuid.UUID) -> CustomTool:
    tool = await session.get(CustomTool, tool_id)
    if tool is None:
        raise not_found("Tool")
    return tool


def _audit_view(tool: CustomTool) -> dict[str, Any]:
    return {
        "name": tool.name,
        "service": tool.service,
        "path_template": tool.path_template,
        "query_params": tool.query_params,
        "required_permission": tool.required_permission,
        "enabled": tool.enabled,
    }


@router.patch("/{tool_id}", response_model=ToolOut, dependencies=_feature)
async def update_tool(
    tool_id: uuid.UUID, body: ToolPatch, request: Request, session: DbSession, principal: Manager
) -> ToolOut:
    tool = await _custom_or_404(session, tool_id)
    before = _audit_view(tool)
    current = {
        "name": tool.name,
        "title": tool.title,
        "description": tool.description,
        "input_schema": tool.input_schema,
        "service": tool.service,
        "method": tool.method,
        "path_template": tool.path_template,
        "query_params": tool.query_params,
        "required_permission": tool.required_permission,
        "enabled": tool.enabled,
    }
    patch = body.model_dump(exclude_unset=True)
    fields = _definition(current | patch)
    for key, value in fields.items():
        setattr(tool, key, value)
    tool.updated_by_email = principal.email
    await session.commit()
    await session.refresh(tool)
    _registry(request).invalidate()
    await record_audit(
        request.app.state.bus,
        action="mcp_tool.updated",
        entity_type="mcp_tool",
        entity_id=tool.name,
        summary=f"Updated MCP tool {tool.name}",
        principal=principal,
        before=before,
        after=_audit_view(tool),
        request=request,
    )
    return _out_custom(tool)


@router.delete("/{tool_id}", status_code=204, dependencies=_feature)
async def delete_tool(tool_id: uuid.UUID, request: Request, session: DbSession, principal: Manager) -> Response:
    tool = await _custom_or_404(session, tool_id)
    before = _audit_view(tool)
    await session.delete(tool)
    await session.commit()
    _registry(request).invalidate()
    await record_audit(
        request.app.state.bus,
        action="mcp_tool.deleted",
        entity_type="mcp_tool",
        entity_id=before["name"],
        summary=f"Deleted MCP tool {before['name']}",
        principal=principal,
        before=before,
        request=request,
    )
    return Response(status_code=204)


@router.post("/{tool_ref}/test", response_model=TestOut, dependencies=_feature)
async def test_tool(tool_ref: str, body: TestIn, request: Request, session: DbSession, principal: Manager) -> TestOut:
    """Run a tool (built-in by name, custom by id) as the caller, even if it is disabled."""
    registry = _registry(request)
    try:
        tool = await _custom_or_404(session, uuid.UUID(tool_ref))
        entry = await registry.find(tool.name)
    except ValueError:
        entry = await registry.find(tool_ref)
    if entry is None:
        raise not_found("Tool")
    caller = McpCaller(principal, request.state.access_token, "external")
    started = time.perf_counter()
    try:
        result = await registry.execute(entry, caller, body.arguments)
        ok = True
    except SchemaError as exc:
        result, ok = f"Invalid arguments: {exc}", False
    except AppError as exc:
        result, ok = exc.message, False
    except TimeoutError:
        result, ok = "The tool took too long to answer.", False
    text = registry.render(result)
    return TestOut(
        ok=ok,
        result=result if len(text) <= registry.max_result_chars else text,
        duration_ms=int((time.perf_counter() - started) * 1000),
    )
