"""Single source of truth for permissions, system roles, feature flags and menus.

Identity seeds its tables from here on startup (insert missing rows; never overwrite admin edits).
The frontend gets the effective result from GET /api/me and GET /api/me/navigation.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Permission:
    code: str
    module: str
    description: str


PERMISSIONS: tuple[Permission, ...] = (
    Permission("dashboard.view", "Dashboard", "View dashboards"),
    Permission("tender.view", "Tenders", "Search and view published tenders"),
    Permission("tender.create", "Tenders", "Create and edit tender drafts for own organisation"),
    Permission("tender.publish", "Tenders", "Publish tenders, issue corrigenda and cancel tenders"),
    Permission("tender.delete", "Tenders", "Delete draft tenders"),
    Permission("tender.manage_all", "Tenders", "Manage tenders of any organisation"),
    Permission("tender.export", "Tenders", "Export tender lists to CSV"),
    Permission("clarification.ask", "Clarifications", "Ask pre-bid clarification questions"),
    Permission("clarification.answer", "Clarifications", "Answer clarification questions on own tenders"),
    Permission("bid.submit", "Bids", "Prepare and submit bids for own organisation"),
    Permission("bid.view_own", "Bids", "View own organisation's bids"),
    Permission("bid.view_received", "Bids", "View bids received on own organisation's tenders"),
    Permission("bid.view_all", "Bids", "View bids on any tender (read-only, for audit)"),
    Permission("bid.evaluate", "Bids", "Score and qualify bids"),
    Permission("bid.award", "Bids", "Award tenders"),
    Permission("analytics.view", "Analytics", "View analytics dashboards"),
    Permission("analytics.market", "Analytics", "View market intelligence (awards, competition)"),
    Permission("document.upload", "Documents", "Upload documents"),
    Permission("document.view", "Documents", "View and download documents"),
    Permission("ai.chat", "AI", "Use the AI assistant"),
    Permission("ai.insights", "AI", "AI tender summaries and bid-fit scores"),
    Permission("ai.kb_manage", "AI", "Manage the AI knowledge base"),
    Permission("ai.settings", "AI", "Configure AI models and limits"),
    Permission("ai.ui_agent", "AI", "Use the UI agent: the assistant moves pages and fills forms (costly)"),
    Permission("mcp.use", "Developer", "Create API tokens and use the MCP server"),
    Permission("tools.manage", "Developer", "Create and edit MCP tools"),
    Permission("notifications.view", "Notifications", "Receive in-app notifications"),
    Permission("admin.users.view", "Administration", "View users"),
    Permission("admin.users.manage", "Administration", "Invite, edit and suspend users"),
    Permission("admin.admins.manage", "Administration", "Onboard and manage administrators"),
    Permission("admin.roles.manage", "Administration", "Create and edit roles and permissions"),
    Permission("admin.menus.manage", "Administration", "Configure navigation menus"),
    Permission("admin.features.manage", "Administration", "Turn features on and off"),
    Permission("admin.orgs.manage", "Administration", "Manage organisations"),
    Permission("admin.audit.view", "Administration", "View the audit log"),
    Permission("admin.system.view", "Administration", "View system health"),
)
ALL_PERMISSIONS: frozenset[str] = frozenset(p.code for p in PERMISSIONS)


@dataclass(frozen=True, slots=True)
class RoleDef:
    key: str
    name: str
    description: str
    level: int  # higher can manage lower; nobody manages an equal or higher level except super_admin
    permissions: frozenset[str]


_BIDDER = {
    "dashboard.view",
    "tender.view",
    "clarification.ask",
    "bid.submit",
    "bid.view_own",
    "analytics.view",
    "analytics.market",
    "document.upload",
    "document.view",
    "ai.chat",
    "ai.insights",
    "mcp.use",
    "notifications.view",
}
_OFFICER = {
    "dashboard.view",
    "tender.view",
    "tender.create",
    "tender.publish",
    "tender.delete",
    "tender.export",
    "clarification.answer",
    "bid.view_received",
    "bid.award",
    "analytics.view",
    "analytics.market",
    "document.upload",
    "document.view",
    "ai.chat",
    "ai.insights",
    "mcp.use",
    "notifications.view",
}
_EVALUATOR = {
    "dashboard.view",
    "tender.view",
    "bid.view_received",
    "bid.evaluate",
    "document.view",
    "analytics.view",
    "ai.chat",
    "ai.insights",
    "notifications.view",
}
_AUDITOR = {
    "dashboard.view",
    "tender.view",
    "bid.view_all",
    "analytics.view",
    "analytics.market",
    "document.view",
    "admin.audit.view",
    "notifications.view",
}
_VIEWER = {"dashboard.view", "tender.view", "analytics.view", "notifications.view"}

SYSTEM_ROLES: tuple[RoleDef, ...] = (
    RoleDef(
        "super_admin", "Super administrator", "Full control, including onboarding administrators.", 100, ALL_PERMISSIONS
    ),
    RoleDef(
        "admin",
        "Administrator",
        "Manages users, roles, menus, features and organisations.",
        90,
        ALL_PERMISSIONS - {"admin.admins.manage"},
    ),
    RoleDef(
        "procurement_officer",
        "Procurement officer",
        "Creates, publishes and awards tenders for a buyer.",
        50,
        frozenset(_OFFICER),
    ),
    RoleDef("evaluator", "Evaluator", "Scores and qualifies bids on a buyer's tenders.", 40, frozenset(_EVALUATOR)),
    RoleDef("auditor", "Auditor", "Read-only access to tenders, bids and the audit log.", 35, frozenset(_AUDITOR)),
    RoleDef("bidder", "Bidder", "Finds tenders and submits bids for a vendor company.", 30, frozenset(_BIDDER)),
    RoleDef("viewer", "Viewer", "Read-only access to tenders and dashboards.", 10, frozenset(_VIEWER)),
)
DEFAULT_SIGNUP_ROLE = "bidder"


@dataclass(frozen=True, slots=True)
class FeatureDef:
    key: str
    name: str
    description: str
    module: str
    enabled: bool = True


FEATURES: tuple[FeatureDef, ...] = (
    FeatureDef("self_registration", "Self sign-up", "Vendors can create their own accounts.", "Access"),
    FeatureDef("statewise", "Statewise explorer", "Browse tenders state by state on the India tile map.", "Tenders"),
    FeatureDef("bidding", "Online bidding", "Vendors prepare and submit bids online.", "Bids"),
    FeatureDef("evaluation", "Bid evaluation", "Evaluators score bids; officers award.", "Bids"),
    FeatureDef("clarifications", "Pre-bid clarifications", "Bidders ask questions; buyers answer.", "Tenders"),
    FeatureDef("watchlist", "Watchlist", "Bookmark tenders and get deadline reminders.", "Tenders"),
    FeatureDef("saved_searches", "Saved searches & alerts", "Save filters and get alerts for new matches.", "Tenders"),
    FeatureDef("calendar", "Deadline calendar", "Calendar of bid deadlines, openings and pre-bid meetings.", "Tenders"),
    FeatureDef("analytics", "Analytics", "Dashboards by state, domain, value and status.", "Insights"),
    FeatureDef("market_intel", "Market intelligence", "Award prices, discounts and competition.", "Insights"),
    FeatureDef("ai_chat", "AI assistant", "Chat about tenders, documents and general questions.", "AI"),
    FeatureDef("ai_insights", "AI tender insights", "AI summaries and bid/no-bid fit scores.", "AI"),
    FeatureDef("smart_search", "AI smart search", "Search tenders by meaning, not just keywords.", "AI"),
    FeatureDef("documents", "Document uploads", "Upload tender, bid and profile documents.", "Documents"),
    FeatureDef("mcp_access", "API tokens & MCP", "Personal API tokens and the MCP server for AI agents.", "Developer"),
    FeatureDef("tool_builder", "MCP tool builder", "Admins define new MCP tools over backend APIs.", "Developer"),
    FeatureDef(
        "separation_of_duties",
        "Separation of duties",
        "The officer who created a tender cannot publish it (GFR/CVC practice).",
        "Governance",
        enabled=False,
    ),
    FeatureDef("email_notifications", "Email notifications", "Send alerts and reminders by email.", "Notifications"),
    FeatureDef(
        "ui_agent",
        "AI UI agent",
        "The assistant moves pages and fills forms from the chat. Costly: only roles with ai.ui_agent "
        "(administrators).",
        "AI",
        # On by default so every fresh install behaves the same; the ai.ui_agent permission (administrators only)
        # still limits who can use it, and Admin → Features turns it off.
        enabled=True,
    ),
)


@dataclass(frozen=True, slots=True)
class MenuDef:
    key: str
    label: str
    icon: str  # lucide-react icon name in kebab-case
    path: str
    group: str
    sort_order: int
    permission: str | None = None
    feature: str | None = None


MENU_GROUPS: tuple[tuple[str, str], ...] = (
    ("overview", "Overview"),
    ("tenders", "Tenders"),
    ("bidding", "Bidding"),
    ("insights", "Insights"),
    ("ai", "AI"),
    ("admin", "Administration"),
)

MENUS: tuple[MenuDef, ...] = (
    MenuDef("dashboard", "Dashboard", "layout-dashboard", "/dashboard", "overview", 10, "dashboard.view"),
    MenuDef("explore", "Explore tenders", "search", "/tenders", "tenders", 10, "tender.view"),
    MenuDef("states", "Statewise", "map", "/states", "tenders", 20, "tender.view", "statewise"),
    MenuDef("manage", "My tenders", "folder-kanban", "/manage/tenders", "tenders", 30, "tender.create"),
    MenuDef("tender_import", "Import tenders", "file-up", "/manage/import", "tenders", 35, "tender.create"),
    MenuDef("watchlist", "Watchlist", "bookmark", "/watchlist", "tenders", 40, "tender.view", "watchlist"),
    MenuDef("saved", "Saved searches", "bell-ring", "/saved-searches", "tenders", 50, "tender.view", "saved_searches"),
    MenuDef("calendar", "Calendar", "calendar-days", "/calendar", "tenders", 60, "tender.view", "calendar"),
    MenuDef("bids", "My bids", "file-check", "/bids", "bidding", 10, "bid.view_own", "bidding"),
    MenuDef("evaluation", "Evaluation", "scale", "/evaluation", "bidding", 20, "bid.view_received", "evaluation"),
    MenuDef("analytics", "Analytics", "chart-column", "/analytics", "insights", 10, "analytics.view", "analytics"),
    MenuDef(
        "market", "Market intelligence", "trending-up", "/market", "insights", 20, "analytics.market", "market_intel"
    ),
    MenuDef("assistant", "AI assistant", "sparkles", "/assistant", "ai", 10, "ai.chat", "ai_chat"),
    MenuDef("knowledge", "Knowledge base", "library", "/knowledge", "ai", 20, "ai.kb_manage", "ai_chat"),
    MenuDef("developer", "API & MCP", "plug", "/developer", "ai", 30, "mcp.use", "mcp_access"),
    MenuDef("admin_users", "Users", "users", "/admin/users", "admin", 10, "admin.users.view"),
    MenuDef("admin_admins", "Administrators", "shield-check", "/admin/admins", "admin", 20, "admin.admins.manage"),
    MenuDef("admin_roles", "Roles & permissions", "key-round", "/admin/roles", "admin", 30, "admin.roles.manage"),
    MenuDef("admin_menus", "Menus", "list-tree", "/admin/menus", "admin", 40, "admin.menus.manage"),
    MenuDef("admin_features", "Features", "toggle-right", "/admin/features", "admin", 50, "admin.features.manage"),
    MenuDef("admin_orgs", "Organisations", "building-2", "/admin/organizations", "admin", 60, "admin.orgs.manage"),
    MenuDef("admin_tools", "MCP tools", "wrench", "/admin/tools", "admin", 70, "tools.manage", "tool_builder"),
    MenuDef("admin_ai", "AI settings", "bot", "/admin/ai", "admin", 80, "ai.settings"),
    MenuDef("admin_agent", "Agent sessions", "bot", "/admin/agent", "admin", 85, "ai.ui_agent", "ui_agent"),
    MenuDef("admin_audit", "Audit log", "scroll-text", "/admin/audit", "admin", 90, "admin.audit.view"),
    MenuDef("admin_system", "System health", "activity", "/admin/system", "admin", 100, "admin.system.view"),
)
# A super admin always sees these, so nobody can lock the platform's owner out of its controls.
LOCKOUT_PROTECTED_MENUS = frozenset({"admin_menus", "admin_features", "admin_roles", "admin_admins"})
