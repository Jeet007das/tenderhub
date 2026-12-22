"""Roles and permissions. super_admin is immutable; only a super admin edits the admin role."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from tenderhub_common.audit import record_audit
from tenderhub_common.catalog import PERMISSIONS
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, conflict, forbidden, not_found
from tenderhub_common.security import Principal, require_permissions

from ..logic import Actor, bus, load_actor
from ..models import Permission, Role, user_roles
from ..schemas import PermissionItem, PermissionModule, RoleCreate, RoleOut, RolePatch

router = APIRouter(tags=["admin: roles"])
CanManage = Depends(require_permissions("admin.roles.manage"))


async def _user_counts(session: DbSession) -> dict[object, int]:
    rows = await session.execute(select(user_roles.c.role_id, func.count()).group_by(user_roles.c.role_id))
    return {role_id: count for role_id, count in rows.all()}


def _out(role: Role, counts: dict[object, int]) -> RoleOut:
    return RoleOut(
        id=role.id,
        key=role.key,
        name=role.name,
        description=role.description,
        level=role.level,
        is_system=role.is_system,
        permissions=sorted(role.permission_codes),
        user_count=counts.get(role.id, 0),
    )


async def _permissions(session: DbSession, codes: list[str]) -> list[Permission]:
    wanted = set(codes)
    found = list((await session.execute(select(Permission).where(Permission.code.in_(wanted)))).scalars())
    missing = wanted - {p.code for p in found}
    if missing:
        raise AppError(422, "unknown_permission", "Unknown permission: " + ", ".join(sorted(missing)))
    return found


async def _role(session: DbSession, key: str) -> Role:
    role = (await session.execute(select(Role).where(Role.key == key))).scalar_one_or_none()
    if role is None:
        raise not_found("Role")
    return role


def _check_editable(actor: Actor, role: Role) -> None:
    if role.key == "super_admin":
        raise forbidden("The super administrator role can't be changed.")
    if actor.is_super_admin:
        return
    if role.key == "admin":
        raise forbidden("Only a super administrator can change the administrator role.")
    if role.level >= actor.level:
        raise forbidden("You can't change a role at or above your own level.")


@router.get("/admin/roles", response_model=list[RoleOut], dependencies=[CanManage])
async def list_roles(session: DbSession) -> list[RoleOut]:
    roles = (await session.execute(select(Role).order_by(Role.level.desc(), Role.name))).scalars()
    counts = await _user_counts(session)
    return [_out(r, counts) for r in roles]


@router.post("/admin/roles", status_code=201, response_model=RoleOut)
async def create_role(
    body: RoleCreate, request: Request, session: DbSession, principal: Principal = CanManage
) -> RoleOut:
    actor = await load_actor(session, principal)
    if (await session.execute(select(Role.id).where(Role.key == body.key))).first() is not None:
        raise conflict("A role with this key already exists.", "role_exists")
    level = body.level if body.level is not None else 20
    if not actor.is_super_admin and level >= actor.level:
        raise forbidden("A new role must be below your own level.")
    permissions = await _permissions(session, body.permissions)
    actor.check_grants({p.code for p in permissions})
    role = Role(key=body.key, name=body.name, description=body.description, level=level, is_system=False)
    role.permissions = permissions
    session.add(role)
    await session.commit()
    role = await _role(session, body.key)
    await record_audit(
        bus(request),
        principal=principal,
        action="role.created",
        entity_type="role",
        entity_id=role.key,
        summary=f"Created role {role.name}",
        after={"level": role.level, "permissions": sorted(role.permission_codes)},
        request=request,
    )
    return _out(role, {})


@router.patch("/admin/roles/{key}", response_model=RoleOut)
async def patch_role(
    key: str, body: RolePatch, request: Request, session: DbSession, principal: Principal = CanManage
) -> RoleOut:
    actor = await load_actor(session, principal)
    role = await _role(session, key)
    _check_editable(actor, role)
    before = {"name": role.name, "description": role.description, "permissions": sorted(role.permission_codes)}
    if body.name is not None:
        role.name = body.name
    if body.description is not None:
        role.description = body.description
    if body.permissions is not None:
        permissions = await _permissions(session, body.permissions)
        actor.check_grants({p.code for p in permissions} - role.permission_codes)
        role.permissions = permissions
    await session.commit()
    role = await _role(session, key)
    await session.refresh(role, ["permissions"])
    after = {"name": role.name, "description": role.description, "permissions": sorted(role.permission_codes)}
    await record_audit(
        bus(request),
        principal=principal,
        action="role.updated",
        entity_type="role",
        entity_id=role.key,
        summary=f"Updated role {role.name}",
        before=before,
        after=after,
        request=request,
    )
    return _out(role, await _user_counts(session))


@router.delete("/admin/roles/{key}", status_code=204)
async def delete_role(key: str, request: Request, session: DbSession, principal: Principal = CanManage) -> Response:
    actor = await load_actor(session, principal)
    role = await _role(session, key)
    if role.is_system:
        raise conflict("System roles can't be deleted.", "system_role")
    _check_editable(actor, role)
    if (await _user_counts(session)).get(role.id, 0) > 0:
        raise conflict("Remove this role from all users before deleting it.", "role_in_use")
    await session.delete(role)
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="role.deleted",
        entity_type="role",
        entity_id=key,
        summary=f"Deleted role {role.name}",
        request=request,
    )
    return Response(status_code=204)


@router.get("/admin/permissions", response_model=list[PermissionModule], dependencies=[CanManage])
async def list_permissions() -> list[PermissionModule]:
    modules: dict[str, list[PermissionItem]] = {}
    for p in PERMISSIONS:
        modules.setdefault(p.module, []).append(PermissionItem(code=p.code, description=p.description))
    return [PermissionModule(module=m, permissions=items) for m, items in modules.items()]
