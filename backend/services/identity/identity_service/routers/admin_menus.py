"""Admin-controlled navigation: rename, re-icon, regroup, reorder, hide, restrict to roles."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from tenderhub_common.audit import record_audit
from tenderhub_common.catalog import LOCKOUT_PROTECTED_MENUS, MENU_GROUPS, MENUS
from tenderhub_common.db import DbSession
from tenderhub_common.errors import AppError, not_found
from tenderhub_common.security import Principal, require_permissions

from ..logic import bus, roles_by_keys
from ..models import MenuItem
from ..schemas import MenuGroupOut, MenuItemOut, MenuItemsOut, MenuOrderIn, MenuPatch, MenusOut

router = APIRouter(tags=["admin: menus"])
CanManage = Depends(require_permissions("admin.menus.manage"))
GROUP_KEYS = [key for key, _ in MENU_GROUPS]


def _out(item: MenuItem) -> MenuItemOut:
    return MenuItemOut(
        key=item.key,
        label=item.label,
        icon=item.icon,
        path=item.path,
        group=item.menu_group,
        sort_order=item.sort_order,
        permission=item.permission,
        feature=item.feature,
        is_visible=item.is_visible,
        role_keys=list(item.role_keys or []),
        is_lockout_protected=item.key in LOCKOUT_PROTECTED_MENUS,
    )


async def _all(session: DbSession) -> list[MenuItemOut]:
    items = list((await session.execute(select(MenuItem))).scalars())
    order = {key: i for i, key in enumerate(GROUP_KEYS)}
    items.sort(key=lambda m: (order.get(m.menu_group, 99), m.sort_order, m.key))
    return [_out(m) for m in items]


def _check_group(group: str) -> None:
    if group not in GROUP_KEYS:
        raise AppError(422, "unknown_group", f"Unknown menu group '{group}'.", {"groups": GROUP_KEYS})


@router.get("/admin/menus", response_model=MenusOut, dependencies=[CanManage])
async def list_menus(session: DbSession) -> MenusOut:
    return MenusOut(groups=[MenuGroupOut(key=k, label=label) for k, label in MENU_GROUPS], items=await _all(session))


@router.patch("/admin/menus/{key}", response_model=MenuItemOut)
async def patch_menu(
    key: str, body: MenuPatch, request: Request, session: DbSession, principal: Principal = CanManage
) -> MenuItemOut:
    item = await session.get(MenuItem, key)
    if item is None:
        raise not_found("Menu item")
    changes = body.model_dump(exclude_unset=True)
    before = _out(item).model_dump()
    if "group" in changes and body.group is not None:
        _check_group(body.group)
        item.menu_group = body.group
    if body.role_keys is not None:
        await roles_by_keys(session, body.role_keys)
        item.role_keys = sorted(set(body.role_keys))
    for field in ("label", "icon", "sort_order", "is_visible"):
        value = changes.get(field)
        if value is not None:
            setattr(item, field, value)
    await session.commit()
    await session.refresh(item)
    after = _out(item)
    await record_audit(
        bus(request),
        principal=principal,
        action="menu.updated",
        entity_type="menu",
        entity_id=key,
        summary=f"Updated menu '{item.label}'",
        before=before,
        after=after.model_dump(),
        request=request,
    )
    return after


@router.put("/admin/menus/order", response_model=MenuItemsOut)
async def reorder(
    body: MenuOrderIn, request: Request, session: DbSession, principal: Principal = CanManage
) -> MenuItemsOut:
    items = {m.key: m for m in (await session.execute(select(MenuItem))).scalars()}
    missing = [entry.key for entry in body.items if entry.key not in items]
    if missing:
        raise AppError(422, "unknown_menu", "Unknown menu items: " + ", ".join(missing))
    for entry in body.items:
        _check_group(entry.group)
        items[entry.key].menu_group = entry.group
        items[entry.key].sort_order = entry.sort_order
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="menu.reordered",
        entity_type="menu",
        entity_id=None,
        summary=f"Reordered {len(body.items)} menu items",
        after={"items": [e.model_dump() for e in body.items]},
        request=request,
    )
    return MenuItemsOut(items=await _all(session))


@router.post("/admin/menus/reset", response_model=MenuItemsOut)
async def reset(request: Request, session: DbSession, principal: Principal = CanManage) -> MenuItemsOut:
    items = {m.key: m for m in (await session.execute(select(MenuItem))).scalars()}
    for d in MENUS:
        item = items.get(d.key)
        if item is None:
            item = MenuItem(key=d.key)
            session.add(item)
        item.label, item.icon, item.path, item.menu_group = d.label, d.icon, d.path, d.group
        item.sort_order, item.permission, item.feature = d.sort_order, d.permission, d.feature
        item.is_visible, item.role_keys = True, []
    await session.commit()
    await record_audit(
        bus(request),
        principal=principal,
        action="menu.reset",
        entity_type="menu",
        entity_id=None,
        summary="Restored the default navigation",
        request=request,
    )
    return MenuItemsOut(items=await _all(session))
