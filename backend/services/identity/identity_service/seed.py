"""Idempotent startup seeding: catalog (insert missing only), platform org, demo orgs and users."""

from __future__ import annotations

import logging

from sqlalchemy import delete, insert, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from tenderhub_common.catalog import FEATURES, MENUS, PERMISSIONS, SYSTEM_ROLES
from tenderhub_common.demo import DEMO_PASSWORD, DEMO_USERS, PLATFORM_ORG, all_demo_orgs, demo_org

from . import crypto
from .logic import now
from .models import Feature, MenuItem, Organization, Permission, Role, User, role_permissions, user_roles

log = logging.getLogger("identity.seed")


async def seed_catalog(session: AsyncSession) -> None:
    # Permissions: catalog wins (they are not admin-editable).
    for p in PERMISSIONS:
        await session.execute(
            pg_insert(Permission)
            .values(code=p.code, module=p.module, description=p.description)
            .on_conflict_do_update(index_elements=["code"], set_={"module": p.module, "description": p.description})
        )
    await session.flush()

    existing = {r.key: r for r in (await session.execute(select(Role))).scalars()}
    for definition in SYSTEM_ROLES:
        role = existing.get(definition.key)
        if role is None:
            role = Role(
                key=definition.key,
                name=definition.name,
                description=definition.description,
                level=definition.level,
                is_system=True,
            )
            session.add(role)
            await session.flush()
            await session.execute(
                insert(role_permissions),
                [{"role_id": role.id, "permission_code": code} for code in sorted(definition.permissions)],
            )
        elif definition.key == "super_admin":
            # The super admin role is immutable and always holds every permission.
            await session.execute(delete(role_permissions).where(role_permissions.c.role_id == role.id))
            await session.execute(
                insert(role_permissions),
                [{"role_id": role.id, "permission_code": code} for code in sorted(definition.permissions)],
            )

    for f in FEATURES:
        await session.execute(
            pg_insert(Feature)
            .values(key=f.key, name=f.name, description=f.description, module=f.module, enabled=f.enabled, role_keys=[])
            .on_conflict_do_nothing(index_elements=["key"])
        )
    for m in MENUS:
        await session.execute(
            pg_insert(MenuItem)
            .values(
                key=m.key,
                label=m.label,
                icon=m.icon,
                path=m.path,
                menu_group=m.group,
                sort_order=m.sort_order,
                permission=m.permission,
                feature=m.feature,
                is_visible=True,
                role_keys=[],
            )
            .on_conflict_do_nothing(index_elements=["key"])
        )
    await session.execute(
        pg_insert(Organization)
        .values(id=PLATFORM_ORG.id, name=PLATFORM_ORG.name, type="platform", state_code=PLATFORM_ORG.state_code)
        .on_conflict_do_nothing(index_elements=["id"])
    )
    await session.commit()


async def seed_demo(session: AsyncSession) -> None:
    for org in all_demo_orgs():
        if org.type == "platform":
            continue
        values = {
            "name": org.name,
            "type": org.type,
            "state_code": org.state_code,
            "domains": list(org.domains),
            "turnover_cr": org.turnover_cr,
            "msme": org.msme,
            "startup": org.startup,
            "is_demo": True,
        }
        await session.execute(
            pg_insert(Organization).values(id=org.id, **values).on_conflict_do_nothing(index_elements=["id"])
        )
    await session.flush()

    roles = {r.key: r for r in (await session.execute(select(Role))).scalars()}
    existing = {u.email for u in (await session.execute(select(User).where(User.is_demo.is_(True)))).scalars()}
    password_hash: str | None = None
    for demo in DEMO_USERS:
        if demo.email in existing:
            continue
        if await session.get(User, demo.id) is not None:
            continue
        password_hash = password_hash or crypto.hash_password(DEMO_PASSWORD)
        user = User(
            id=demo.id,
            email=demo.email,
            password_hash=password_hash,
            full_name=demo.full_name,
            designation=demo.designation,
            organization_id=demo_org(demo.org_key).id,
            status="active",
            email_verified_at=now(),
            is_demo=True,
        )
        session.add(user)
        await session.flush()
        await session.execute(insert(user_roles).values(user_id=user.id, role_id=roles[demo.role].id))
    await session.commit()
    log.info("demo data ready")
