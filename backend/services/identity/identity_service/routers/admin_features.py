"""Feature flags. Every change is mirrored to Redis at once, so all services enforce it immediately."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from tenderhub_common.audit import record_audit
from tenderhub_common.db import DbSession
from tenderhub_common.errors import not_found
from tenderhub_common.security import Principal, require_permissions

from ..logic import all_features, bus, mirror_features, roles_by_keys
from ..models import Feature
from ..schemas import FeatureOut, FeaturePatch

router = APIRouter(tags=["admin: features"])
CanManage = Depends(require_permissions("admin.features.manage"))


def _out(f: Feature) -> FeatureOut:
    return FeatureOut(
        key=f.key,
        name=f.name,
        description=f.description,
        module=f.module,
        enabled=f.enabled,
        role_keys=list(f.role_keys or []),
        updated_at=f.updated_at,
        updated_by_email=f.updated_by_email,
    )


@router.get("/admin/features", response_model=list[FeatureOut], dependencies=[CanManage])
async def list_features(session: DbSession) -> list[FeatureOut]:
    return [_out(f) for f in await all_features(session)]


@router.patch("/admin/features/{key}", response_model=FeatureOut)
async def patch_feature(
    key: str, body: FeaturePatch, request: Request, session: DbSession, principal: Principal = CanManage
) -> FeatureOut:
    feature = await session.get(Feature, key)
    if feature is None:
        raise not_found("Feature")
    before = {"enabled": feature.enabled, "role_keys": list(feature.role_keys or [])}
    if body.enabled is not None:
        feature.enabled = body.enabled
    if body.role_keys is not None:
        await roles_by_keys(session, body.role_keys)
        feature.role_keys = sorted(set(body.role_keys))
    feature.updated_by_email = principal.email
    await session.commit()
    await session.refresh(feature)
    await mirror_features(session, request.app.state.features)
    after = {"enabled": feature.enabled, "role_keys": list(feature.role_keys or [])}
    state = "on" if feature.enabled else "off"
    await record_audit(
        bus(request),
        principal=principal,
        action="feature.updated",
        entity_type="feature",
        entity_id=key,
        summary=f"Turned {feature.name} {state}"
        + (f" for {', '.join(feature.role_keys)}" if feature.enabled and feature.role_keys else ""),
        before=before,
        after=after,
        request=request,
    )
    return _out(feature)
