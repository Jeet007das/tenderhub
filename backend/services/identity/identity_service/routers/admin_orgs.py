from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import not_found
from tenderhub_common.pagination import Page, Pagination
from tenderhub_common.security import Principal, require_permissions

from ..logic import bus, member_counts, org_out
from ..models import Organization
from ..schemas import OrganizationAdminPatch, OrganizationCreate, OrganizationOut
from .me import validate_org_fields

router = APIRouter(tags=["admin: organisations"])
CanManage = Depends(require_permissions("admin.orgs.manage"))


@router.get("/admin/organizations", response_model=Page[OrganizationOut], dependencies=[CanManage])
async def list_organizations(
    session: DbSession,
    paging: Pagination,
    q: Annotated[str | None, Query(max_length=100)] = None,
    type: Annotated[str | None, Query(max_length=16)] = None,
    state_code: Annotated[str | None, Query(max_length=4)] = None,
) -> Page[OrganizationOut]:
    query = select(Organization)
    if q:
        query = query.where(Organization.name.icontains(q, autoescape=True))
    if type:
        query = query.where(Organization.type == type)
    if state_code:
        query = query.where(Organization.state_code == state_code.upper())
    total = (await session.execute(select(func.count()).select_from(query.subquery()))).scalar_one()
    orgs = list(
        (
            await session.execute(
                query.order_by(Organization.type, Organization.name).offset(paging.offset).limit(paging.page_size)
            )
        ).scalars()
    )
    counts = await member_counts(session, [o.id for o in orgs])
    return Page[OrganizationOut](
        items=[org_out(o, counts.get(o.id, 0)) for o in orgs], total=total, page=paging.page, page_size=paging.page_size
    )


@router.post("/admin/organizations", status_code=201, response_model=OrganizationOut)
async def create_organization(
    body: OrganizationCreate, request: Request, session: DbSession, principal: Principal = CanManage
) -> OrganizationOut:
    fields = body.model_dump(exclude_unset=True)
    validate_org_fields(fields)
    org = Organization(**fields)
    session.add(org)
    await session.commit()
    await session.refresh(org)
    await record_audit(
        bus(request),
        principal=principal,
        action="organization.created",
        entity_type="organization",
        entity_id=org.id,
        summary=f"Created {org.type} organisation {org.name}",
        after=fields,
        request=request,
    )
    return org_out(org)


@router.patch("/admin/organizations/{org_id}", response_model=OrganizationOut)
async def patch_organization(
    org_id: uuid.UUID,
    body: OrganizationAdminPatch,
    request: Request,
    session: DbSession,
    principal: Principal = CanManage,
) -> OrganizationOut:
    org = await session.get(Organization, org_id)
    if org is None:
        raise not_found("Organisation")
    changes = body.model_dump(exclude_unset=True)
    validate_org_fields(changes)
    before = {k: getattr(org, k) for k in changes}
    for field, value in changes.items():
        setattr(org, field, value)
    await session.commit()
    await session.refresh(org)
    await record_audit(
        bus(request),
        principal=principal,
        action="organization.updated",
        entity_type="organization",
        entity_id=org.id,
        summary=f"Updated organisation {org.name}",
        before=before,
        after=changes,
        request=request,
    )
    counts = await member_counts(session, [org.id])
    return org_out(org, counts.get(org.id, 0))
