"""Request and response shapes (docs/API_CONTRACT.md section 4)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, EmailStr, Field, StringConstraints, field_validator

GSTIN = r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$"
PAN = r"^[A-Z]{5}[0-9]{4}[A-Z]$"
PHONE = r"^\+?[0-9][0-9 \-]{6,19}$"
ROLE_KEY = r"^[a-z][a-z0-9_]{2,40}$"
ICON = r"^[a-z0-9]+(-[a-z0-9]+)*$"

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
OrgName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200)]
Password = Annotated[str, StringConstraints(min_length=1, max_length=128)]
OrgType = Literal["platform", "buyer", "vendor"]


def _upper(value: object) -> object:
    return value.strip().upper() if isinstance(value, str) else value


Gstin = Annotated[str, BeforeValidator(_upper), StringConstraints(pattern=GSTIN)]
Pan = Annotated[str, BeforeValidator(_upper), StringConstraints(pattern=PAN)]
StateCode = Annotated[str, BeforeValidator(_upper), StringConstraints(min_length=2, max_length=2)]
UserStatus = Literal["invited", "pending_verification", "active", "suspended"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _lower(value: str) -> str:
    return value.strip().lower()


class EmailIn(Strict):
    email: EmailStr

    @field_validator("email", mode="after")
    @classmethod
    def _norm(cls, v: str) -> str:
        return _lower(v)


# ---- public / auth -------------------------------------------------------------------------------
class PublicConfig(BaseModel):
    app_name: str
    self_registration: bool
    email_verification_required: bool


class RegisterIn(EmailIn):
    password: Password
    full_name: Name
    organization_name: OrgName
    gstin: Gstin | None = None
    state_code: StateCode | None = None
    phone: Annotated[str, StringConstraints(strip_whitespace=True, pattern=PHONE)] | None = None


class RegisterOut(BaseModel):
    message: str
    verification_required: bool


class LoginIn(EmailIn):
    password: Password


class TokenIn(Strict):
    token: Annotated[str, StringConstraints(min_length=10, max_length=200)]


class ResetPasswordIn(TokenIn):
    password: Password


class AcceptInviteIn(Strict):
    full_name: Name
    password: Password


class MessageOut(BaseModel):
    message: str


# ---- me ------------------------------------------------------------------------------------------
class OrgBrief(BaseModel):
    id: uuid.UUID
    name: str
    type: str
    state_code: str | None = None
    is_demo: bool = False


class RoleBrief(BaseModel):
    key: str
    name: str


class MeOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone: str | None
    designation: str | None
    avatar_document_id: uuid.UUID | None
    status: str
    email_verified: bool
    organization: OrgBrief | None
    roles: list[RoleBrief]
    permissions: list[str]
    features: dict[str, bool]
    is_super_admin: bool
    created_at: datetime
    last_login_at: datetime | None


class LoginResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105
    expires_in: int
    user: MeOut
    # The app signs the user out after this many seconds without activity (0: never).
    idle_timeout_seconds: int = 0


class MePatch(Strict):
    full_name: Name | None = None
    phone: Annotated[str, StringConstraints(strip_whitespace=True, pattern=PHONE)] | None = None
    designation: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    avatar_document_id: uuid.UUID | None = None


class ChangePasswordIn(Strict):
    current_password: Password
    new_password: Password


class NavItem(BaseModel):
    key: str
    label: str
    icon: str
    path: str


class NavGroup(BaseModel):
    key: str
    label: str
    items: list[NavItem]


class NavigationOut(BaseModel):
    groups: list[NavGroup]


class SessionOut(BaseModel):
    id: uuid.UUID
    user_agent: str | None
    ip: str | None
    created_at: datetime
    last_used_at: datetime | None
    current: bool


# ---- organizations -------------------------------------------------------------------------------
class OrganizationOut(BaseModel):
    id: uuid.UUID
    name: str
    type: str
    state_code: str | None
    city: str | None
    address: str | None
    gstin: str | None
    pan: str | None
    udyam_number: str | None
    domains: list[str]
    states_served: list[str]
    turnover_cr: float | None
    msme: bool
    startup: bool
    is_demo: bool
    member_count: int = 0
    created_at: datetime


class OrganizationFields(Strict):
    name: OrgName | None = None
    state_code: StateCode | None = None
    city: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    address: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    gstin: Gstin | None = None
    pan: Pan | None = None
    udyam_number: Annotated[str, StringConstraints(strip_whitespace=True, max_length=32)] | None = None
    domains: list[Annotated[str, StringConstraints(max_length=48)]] | None = Field(default=None, max_length=30)
    states_served: list[StateCode] | None = Field(default=None, max_length=40)
    turnover_cr: float | None = Field(default=None, ge=0, le=1_000_000)
    msme: bool | None = None
    startup: bool | None = None


class OrganizationCreate(OrganizationFields):
    name: OrgName
    type: OrgType


class OrganizationAdminPatch(OrganizationFields):
    type: OrgType | None = None


class OrgLookupOut(BaseModel):
    id: uuid.UUID
    name: str
    type: str
    state_code: str | None


# ---- API tokens ----------------------------------------------------------------------------------
class ApiTokenOut(BaseModel):
    id: uuid.UUID
    name: str
    prefix: str
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime


class ApiTokenCreate(Strict):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    expires_in_days: Literal[30, 90, 365] = 90


class ApiTokenCreated(ApiTokenOut):
    token: str


# ---- admin users ---------------------------------------------------------------------------------
class OrgMini(BaseModel):
    id: uuid.UUID
    name: str
    type: str


class AdminUserOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    status: str
    roles: list[RoleBrief]
    organization: OrgMini | None
    designation: str | None
    avatar_document_id: uuid.UUID | None
    last_login_at: datetime | None
    created_at: datetime


RoleKey = Annotated[str, StringConstraints(pattern=ROLE_KEY)]


class InviteUserIn(EmailIn):
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    role_keys: list[RoleKey] = Field(min_length=1, max_length=10)
    organization_id: uuid.UUID


class AdminUserPatch(Strict):
    full_name: Name | None = None
    status: Literal["active", "suspended"] | None = None
    role_keys: list[RoleKey] | None = Field(default=None, min_length=1, max_length=10)
    organization_id: uuid.UUID | None = None


class InviteAdminIn(EmailIn):
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    role_key: Literal["admin", "super_admin"]


class PromoteIn(Strict):
    role_key: Literal["admin", "super_admin"]


# ---- roles / permissions -------------------------------------------------------------------------
class RoleOut(BaseModel):
    id: uuid.UUID
    key: str
    name: str
    description: str
    level: int
    is_system: bool
    permissions: list[str]
    user_count: int


class RoleCreate(Strict):
    key: RoleKey
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    level: int | None = Field(default=None, ge=1, le=99)
    permissions: list[str] = Field(default_factory=list, max_length=200)


class RolePatch(Strict):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)] | None = None
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
    permissions: list[str] | None = Field(default=None, max_length=200)


class PermissionItem(BaseModel):
    code: str
    description: str


class PermissionModule(BaseModel):
    module: str
    permissions: list[PermissionItem]


# ---- menus / features ----------------------------------------------------------------------------
class MenuItemOut(BaseModel):
    key: str
    label: str
    icon: str
    path: str
    group: str
    sort_order: int
    permission: str | None
    feature: str | None
    is_visible: bool
    role_keys: list[str]
    is_lockout_protected: bool


class MenuGroupOut(BaseModel):
    key: str
    label: str


class MenusOut(BaseModel):
    groups: list[MenuGroupOut]
    items: list[MenuItemOut]


class MenuItemsOut(BaseModel):
    items: list[MenuItemOut]


class MenuPatch(Strict):
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] | None = None
    icon: Annotated[str, StringConstraints(pattern=ICON, max_length=48)] | None = None
    group: str | None = None
    sort_order: int | None = Field(default=None, ge=0, le=10_000)
    is_visible: bool | None = None
    role_keys: list[RoleKey] | None = Field(default=None, max_length=30)


class MenuOrderItem(Strict):
    key: str
    group: str
    sort_order: int = Field(ge=0, le=10_000)


class MenuOrderIn(Strict):
    items: list[MenuOrderItem] = Field(min_length=1, max_length=200)


class FeatureOut(BaseModel):
    key: str
    name: str
    description: str
    module: str
    enabled: bool
    role_keys: list[str]
    updated_at: datetime
    updated_by_email: str | None


class FeaturePatch(Strict):
    enabled: bool | None = None
    role_keys: list[RoleKey] | None = Field(default=None, max_length=30)


# ---- internal ------------------------------------------------------------------------------------
class InternalUser(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    status: str
    organization_id: uuid.UUID | None = None
    role_keys: list[str] = []


class BatchIn(BaseModel):
    ids: list[uuid.UUID] = Field(max_length=1000)


class MemberOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str


class ExchangeOut(BaseModel):
    access_token: str
    expires_in: int
    user_id: uuid.UUID
