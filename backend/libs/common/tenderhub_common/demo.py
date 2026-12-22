"""Demo organisations and accounts for local development. Deterministic ids keep services consistent.

Every demo record is fictional and flagged is_demo. Demo users use the reserved domain demo.example,
so no real mailbox can ever receive their mail. Never seed these in prod.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from .reference import STATES

NAMESPACE = uuid.UUID("8d0f6a3e-5b5c-4c1e-9b8a-2f4c6d7e8a90")
DEMO_PASSWORD = "Tender@2026!"  # noqa: S105 - dev-only demo accounts
DEMO_EMAIL_DOMAIN = "demo.example"


def demo_uuid(kind: str, key: str) -> uuid.UUID:
    return uuid.uuid5(NAMESPACE, f"{kind}:{key}")


@dataclass(frozen=True, slots=True)
class DemoOrg:
    key: str
    name: str
    type: str  # platform | buyer | vendor
    state_code: str | None
    domains: tuple[str, ...] = ()
    turnover_cr: float | None = None
    msme: bool = False
    startup: bool = False
    id: uuid.UUID = field(init=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "id", demo_uuid("org", self.key))


PLATFORM_ORG = DemoOrg("platform", "TenderHub Platform", "platform", "MH")

BUYER_DEPARTMENTS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("pwd", "Public Works Department", ("civil-works", "roads-highways", "housing", "tourism-culture")),
    ("health", "Health & Family Welfare Department", ("healthcare", "environment")),
    ("water", "Water Resources Department", ("water-sanitation", "agriculture")),
    ("urban", "Urban Development Department", ("smart-city", "environment", "transport", "facility-management")),
    ("power", "Power Distribution Company", ("electrical-power", "renewable-energy")),
    ("edu", "School Education Department", ("education", "office-supplies", "facility-management")),
    ("it", "IT & e-Governance Society", ("it-software", "telecom", "consultancy", "defence-security")),
)


def buyer_orgs() -> list[DemoOrg]:
    return [
        DemoOrg(f"buyer:{state.code}:{key}", f"{name}, {state.name}", "buyer", state.code, domains)
        for state in STATES
        for key, name, domains in BUYER_DEPARTMENTS
    ]


VENDOR_ORGS: tuple[DemoOrg, ...] = (
    DemoOrg(
        "vendor:sahyadri", "Sahyadri Infra Projects Pvt Ltd", "vendor", "MH", ("civil-works", "roads-highways"), 85.0
    ),
    DemoOrg(
        "vendor:deccan",
        "Deccan Digital Systems Pvt Ltd",
        "vendor",
        "TG",
        ("it-software", "telecom", "smart-city"),
        42.0,
        msme=True,
    ),
    DemoOrg("vendor:ganga", "Ganga Water Technologies Ltd", "vendor", "UP", ("water-sanitation", "environment"), 120.0),
    DemoOrg(
        "vendor:konark",
        "Konark Power Engineering Pvt Ltd",
        "vendor",
        "OD",
        ("electrical-power", "renewable-energy"),
        64.0,
    ),
    DemoOrg("vendor:nilgiri", "Nilgiri Healthcare Supplies Pvt Ltd", "vendor", "TN", ("healthcare",), 28.0, msme=True),
    DemoOrg("vendor:thar", "Thar Solar Energy Pvt Ltd", "vendor", "RJ", ("renewable-energy",), 55.0, startup=True),
    DemoOrg(
        "vendor:brahmaputra", "Brahmaputra Builders & Co", "vendor", "AS", ("civil-works", "housing"), 18.0, msme=True
    ),
    DemoOrg(
        "vendor:malabar",
        "Malabar Smart Solutions LLP",
        "vendor",
        "KL",
        ("it-software", "education"),
        9.0,
        msme=True,
        startup=True,
    ),
    DemoOrg("vendor:vindhya", "Vindhya Roadways Ltd", "vendor", "MP", ("roads-highways", "transport"), 210.0),
    DemoOrg(
        "vendor:coromandel",
        "Coromandel Facility Services Pvt Ltd",
        "vendor",
        "TN",
        ("facility-management", "defence-security"),
        35.0,
    ),
    DemoOrg("vendor:indus", "Indus Rail Systems Pvt Ltd", "vendor", "PB", ("railways", "electrical-power"), 140.0),
    DemoOrg("vendor:hooghly", "Hooghly Consulting Engineers LLP", "vendor", "WB", ("consultancy",), 12.0, msme=True),
    DemoOrg(
        "vendor:kaveri",
        "Kaveri Agro Infra Pvt Ltd",
        "vendor",
        "KA",
        ("agriculture", "water-sanitation"),
        22.0,
        msme=True,
    ),
    DemoOrg(
        "vendor:aravali",
        "Aravali Security Services Pvt Ltd",
        "vendor",
        "HR",
        ("defence-security", "facility-management"),
        16.0,
        msme=True,
    ),
    DemoOrg("vendor:narmada", "Narmada Medical Devices Pvt Ltd", "vendor", "GJ", ("healthcare",), 47.0),
    DemoOrg(
        "vendor:himalayan",
        "Himalayan Green Works Pvt Ltd",
        "vendor",
        "UK",
        ("environment", "tourism-culture"),
        8.0,
        msme=True,
        startup=True,
    ),
    DemoOrg("vendor:urbanmobility", "Bharat Urban Mobility Pvt Ltd", "vendor", "KA", ("smart-city", "transport"), 75.0),
    DemoOrg("vendor:godavari", "Godavari Pipelines Ltd", "vendor", "AP", ("oil-gas", "water-sanitation"), 160.0),
    DemoOrg("vendor:chhotanagpur", "Chhota Nagpur Mining Services Pvt Ltd", "vendor", "JH", ("mining-minerals",), 95.0),
    DemoOrg(
        "vendor:saraswati",
        "Saraswati EduTech Pvt Ltd",
        "vendor",
        "BR",
        ("education", "it-software"),
        6.0,
        msme=True,
        startup=True,
    ),
    DemoOrg("vendor:lakshya", "Lakshya Office Solutions", "vendor", "DL", ("office-supplies",), 4.0, msme=True),
    DemoOrg("vendor:konkan", "Konkan Housing Developers Pvt Ltd", "vendor", "MH", ("housing", "civil-works"), 130.0),
    DemoOrg("vendor:eastern", "Eastern Telecom Networks Pvt Ltd", "vendor", "WB", ("telecom",), 58.0),
    DemoOrg(
        "vendor:mahanadi",
        "Mahanadi Construction Co",
        "vendor",
        "CG",
        ("civil-works", "roads-highways"),
        44.0,
        msme=True,
    ),
)

MH_PWD = next(o for o in buyer_orgs() if o.key == "buyer:MH:pwd")


@dataclass(frozen=True, slots=True)
class DemoUser:
    email: str
    full_name: str
    role: str
    org_key: str
    designation: str
    id: uuid.UUID = field(init=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "id", demo_uuid("user", self.email))


DEMO_USERS: tuple[DemoUser, ...] = (
    DemoUser(f"admin@{DEMO_EMAIL_DOMAIN}", "Priya Nair", "admin", "platform", "Platform Administrator"),
    DemoUser(
        f"officer@{DEMO_EMAIL_DOMAIN}", "Rahul Deshmukh", "procurement_officer", "buyer:MH:pwd", "Executive Engineer"
    ),
    DemoUser(f"evaluator@{DEMO_EMAIL_DOMAIN}", "Meera Kulkarni", "evaluator", "buyer:MH:pwd", "Technical Evaluator"),
    DemoUser(f"bidder@{DEMO_EMAIL_DOMAIN}", "Arjun Patil", "bidder", "vendor:sahyadri", "Bid Manager"),
    DemoUser(f"bidder2@{DEMO_EMAIL_DOMAIN}", "Kavya Reddy", "bidder", "vendor:deccan", "Business Development Lead"),
    DemoUser(f"auditor@{DEMO_EMAIL_DOMAIN}", "Sanjay Verma", "auditor", "platform", "Internal Auditor"),
    DemoUser(f"viewer@{DEMO_EMAIL_DOMAIN}", "Neha Gupta", "viewer", "platform", "Analyst"),
)


def all_demo_orgs() -> list[DemoOrg]:
    return [PLATFORM_ORG, *buyer_orgs(), *VENDOR_ORGS]


def demo_org(key: str) -> DemoOrg:
    return next(o for o in all_demo_orgs() if o.key == key)
