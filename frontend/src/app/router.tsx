import { lazy, type ComponentType, type LazyExoticComponent } from "react"
import { createBrowserRouter, Navigate, type RouteObject } from "react-router"

import { registerRouteTree, type GuardSpec } from "@/agent/catalog"
import { Guard } from "@/components/common/Guard"
import { AppShell } from "@/components/layout/AppShell"
import RouteError from "@/pages/errors/RouteError"

type Page = LazyExoticComponent<ComponentType>
const p = (load: () => Promise<{ default: ComponentType }>): Page => lazy(load)

const Pages = {
  // public
  Login: p(() => import("@/pages/auth/LoginPage")),
  Register: p(() => import("@/pages/auth/RegisterPage")),
  VerifyEmail: p(() => import("@/pages/auth/VerifyEmailPage")),
  ForgotPassword: p(() => import("@/pages/auth/ForgotPasswordPage")),
  ResetPassword: p(() => import("@/pages/auth/ResetPasswordPage")),
  AcceptInvite: p(() => import("@/pages/auth/AcceptInvitePage")),
  // explore & insights
  Dashboard: p(() => import("@/pages/dashboard/DashboardPage")),
  Explore: p(() => import("@/pages/tenders/ExplorePage")),
  TenderDetail: p(() => import("@/pages/tenders/TenderDetailPage")),
  States: p(() => import("@/pages/states/StatesPage")),
  StateDetail: p(() => import("@/pages/states/StateDetailPage")),
  Watchlist: p(() => import("@/pages/tenders/WatchlistPage")),
  SavedSearches: p(() => import("@/pages/tenders/SavedSearchesPage")),
  Calendar: p(() => import("@/pages/tenders/CalendarPage")),
  Analytics: p(() => import("@/pages/analytics/AnalyticsPage")),
  Market: p(() => import("@/pages/analytics/MarketPage")),
  Notifications: p(() => import("@/pages/notifications/NotificationsPage")),
  // workflows & AI
  ManageTenders: p(() => import("@/pages/manage/ManageTendersPage")),
  TenderWizard: p(() => import("@/pages/manage/TenderWizardPage")),
  ImportTenders: p(() => import("@/pages/manage/ImportTendersPage")),
  MyBids: p(() => import("@/pages/bids/MyBidsPage")),
  Bid: p(() => import("@/pages/bids/BidPage")),
  EvaluationQueue: p(() => import("@/pages/evaluation/EvaluationQueuePage")),
  EvaluationWorkspace: p(() => import("@/pages/evaluation/EvaluationWorkspacePage")),
  Assistant: p(() => import("@/pages/assistant/AssistantPage")),
  Knowledge: p(() => import("@/pages/knowledge/KnowledgePage")),
  Developer: p(() => import("@/pages/developer/DeveloperPage")),
  Profile: p(() => import("@/pages/profile/ProfilePage")),
  // administration
  Users: p(() => import("@/pages/admin/UsersPage")),
  Admins: p(() => import("@/pages/admin/AdminsPage")),
  Roles: p(() => import("@/pages/admin/RolesPage")),
  Menus: p(() => import("@/pages/admin/MenusPage")),
  Features: p(() => import("@/pages/admin/FeaturesPage")),
  Organizations: p(() => import("@/pages/admin/OrganizationsPage")),
  Tools: p(() => import("@/pages/admin/ToolsPage")),
  AiSettings: p(() => import("@/pages/admin/AiSettingsPage")),
  Audit: p(() => import("@/pages/admin/AuditPage")),
  AgentSessions: p(() => import("@/pages/admin/AgentSessionsPage")),
  System: p(() => import("@/pages/admin/SystemPage")),
  NotFound: p(() => import("@/pages/errors/NotFoundPage")),
}

function route(path: string, Component: Page, crumb: string, guard: GuardSpec = {}): RouteObject {
  return {
    path,
    // The guard is also read by the UI agent's catalog, to list only pages this user may open.
    handle: { crumb, guard },
    element: (
      <Guard {...guard}>
        <Component />
      </Guard>
    ),
  }
}

const publicRoute = (path: string, Component: Page): RouteObject => ({ path, element: <Component /> })

export const routes: RouteObject[] = [
  publicRoute("/login", Pages.Login),
  publicRoute("/register", Pages.Register),
  publicRoute("/verify-email", Pages.VerifyEmail),
  publicRoute("/forgot-password", Pages.ForgotPassword),
  publicRoute("/reset-password", Pages.ResetPassword),
  publicRoute("/accept-invite", Pages.AcceptInvite),
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      route("dashboard", Pages.Dashboard, "Dashboard", { perm: "dashboard.view" }),
      {
        path: "tenders",
        handle: { crumb: "Explore tenders" },
        children: [
          { index: true, handle: { guard: { perm: "tender.view" } }, element: <Guard perm="tender.view"><Pages.Explore /></Guard> },
          route(":id", Pages.TenderDetail, "Tender", { perm: "tender.view" }),
        ],
      },
      {
        path: "states",
        handle: { crumb: "Statewise" },
        children: [
          {
            index: true,
            handle: { guard: { perm: "tender.view", feature: "statewise" } },
            element: <Guard perm="tender.view" feature="statewise"><Pages.States /></Guard>,
          },
          route(":code", Pages.StateDetail, "State", { perm: "tender.view", feature: "statewise" }),
        ],
      },
      route("watchlist", Pages.Watchlist, "Watchlist", { perm: "tender.view", feature: "watchlist" }),
      route("saved-searches", Pages.SavedSearches, "Saved searches", { perm: "tender.view", feature: "saved_searches" }),
      route("calendar", Pages.Calendar, "Calendar", { perm: "tender.view", feature: "calendar" }),
      route("analytics", Pages.Analytics, "Analytics", { perm: "analytics.view", feature: "analytics" }),
      route("market", Pages.Market, "Market intelligence", { perm: "analytics.market", feature: "market_intel" }),
      route("notifications", Pages.Notifications, "Notifications", { perm: "notifications.view" }),
      {
        path: "manage/tenders",
        handle: { crumb: "My tenders" },
        children: [
          { index: true, handle: { guard: { perm: "tender.create" } }, element: <Guard perm="tender.create"><Pages.ManageTenders /></Guard> },
          route("new", Pages.TenderWizard, "New tender", { perm: "tender.create" }),
          route(":id/edit", Pages.TenderWizard, "Edit tender", { perm: "tender.create" }),
        ],
      },
      route("manage/import", Pages.ImportTenders, "Import tenders", { perm: "tender.create" }),
      {
        path: "bids",
        handle: { crumb: "My bids" },
        children: [
          {
            index: true,
            handle: { guard: { perm: "bid.view_own", feature: "bidding" } },
            element: <Guard perm="bid.view_own" feature="bidding"><Pages.MyBids /></Guard>,
          },
          route(":id", Pages.Bid, "Bid", { perm: "bid.view_own", feature: "bidding" }),
        ],
      },
      {
        path: "evaluation",
        handle: { crumb: "Evaluation" },
        children: [
          {
            index: true,
            handle: { guard: { perm: ["bid.evaluate", "bid.award"], any: true, feature: "evaluation" } },
            element: (
              <Guard perm={["bid.evaluate", "bid.award"]} any feature="evaluation">
                <Pages.EvaluationQueue />
              </Guard>
            ),
          },
          route(":tenderId", Pages.EvaluationWorkspace, "Workspace", {
            perm: ["bid.evaluate", "bid.award", "bid.view_all"],
            any: true,
            feature: "evaluation",
          }),
        ],
      },
      route("assistant", Pages.Assistant, "AI assistant", { perm: "ai.chat", feature: "ai_chat" }),
      route("assistant/:sessionId", Pages.Assistant, "AI assistant", { perm: "ai.chat", feature: "ai_chat" }),
      route("knowledge", Pages.Knowledge, "Knowledge base", { perm: "ai.kb_manage", feature: "ai_chat" }),
      route("developer", Pages.Developer, "API & MCP", { perm: "mcp.use", feature: "mcp_access" }),
      route("profile", Pages.Profile, "Profile"),
      {
        path: "admin",
        handle: { crumb: "Administration" },
        children: [
          { index: true, element: <Navigate to="/admin/users" replace /> },
          route("users", Pages.Users, "Users", { perm: "admin.users.view" }),
          route("admins", Pages.Admins, "Administrators", { perm: "admin.admins.manage" }),
          route("roles", Pages.Roles, "Roles & permissions", { perm: "admin.roles.manage" }),
          route("menus", Pages.Menus, "Menus", { perm: "admin.menus.manage" }),
          route("features", Pages.Features, "Features", { perm: "admin.features.manage" }),
          route("organizations", Pages.Organizations, "Organisations", { perm: "admin.orgs.manage" }),
          route("tools", Pages.Tools, "MCP tools", { perm: "tools.manage", feature: "tool_builder" }),
          route("ai", Pages.AiSettings, "AI settings", { perm: "ai.settings" }),
          route("audit", Pages.Audit, "Audit log", { perm: "admin.audit.view" }),
          route("agent", Pages.AgentSessions, "Agent sessions", { perm: "ai.ui_agent", feature: "ui_agent" }),
          route("system", Pages.System, "System health", { perm: "admin.system.view" }),
        ],
      },
      { path: "*", element: <Pages.NotFound /> },
    ],
  },
]

registerRouteTree(routes)

export const router = createBrowserRouter(routes)
