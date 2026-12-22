import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { AdminUser, McpTool, MenuItem } from "@/lib/types"
import AdminsPage from "@/pages/admin/AdminsPage"
import MenusPage from "@/pages/admin/MenusPage"
import ToolsPage from "@/pages/admin/ToolsPage"

import { FALLBACK_ROLES } from "../constants"
import { mockApi, renderAdmin } from "./helpers"

afterEach(() => vi.unstubAllGlobals())

const menu = (over: Partial<MenuItem>): MenuItem => ({
  key: "dashboard",
  label: "Dashboard",
  icon: "layout-dashboard",
  path: "/",
  group: "overview",
  sort_order: 10,
  permission: null,
  feature: null,
  is_visible: true,
  role_keys: [],
  is_lockout_protected: false,
  ...over,
})

describe("MenusPage", () => {
  it("previews the sidebar for a role and marks protected items", async () => {
    mockApi({
      "GET /api/admin/menus": {
        groups: [
          { key: "overview", label: "Overview" },
          { key: "admin", label: "Administration" },
        ],
        items: [
          menu({}),
          menu({ key: "admin_users", label: "Users", group: "admin", path: "/admin/users", permission: "admin.users.view" }),
          menu({ key: "admin_menus", label: "Menus", group: "admin", path: "/admin/menus", permission: "admin.menus.manage", is_lockout_protected: true }),
        ],
      },
      "GET /api/admin/roles": FALLBACK_ROLES.map((r) => (r.key === "viewer" ? { ...r, permissions: ["tender.view"] } : r)),
      "GET /api/admin/features": [],
    })
    renderAdmin(<MenusPage />)
    const preview = await screen.findByRole("navigation", { name: "Sidebar preview" })
    await waitFor(() => expect(within(preview).getByText("Dashboard")).toBeInTheDocument())
    expect(within(preview).queryByText("Users")).not.toBeInTheDocument()
    expect(screen.getAllByText("Protected")).toHaveLength(1)
    expect(screen.getByRole("button", { name: /Save order/ })).toBeDisabled()
  })
})

const admin = (over: Partial<AdminUser>): AdminUser => ({
  id: "me-1",
  email: "root@tenderhub.test",
  full_name: "Root Admin",
  status: "active",
  roles: [{ key: "super_admin", name: "Super administrator" }],
  organization: null,
  designation: null,
  avatar_document_id: null,
  last_login_at: null,
  created_at: "2026-01-01T00:00:00Z",
  ...over,
})

describe("AdminsPage", () => {
  it("protects yourself and the last super admin, and revokes others after confirming", async () => {
    const other = admin({ id: "a2", email: "ops@tenderhub.test", full_name: "Ops Admin", roles: [{ key: "admin", name: "Administrator" }] })
    const api = mockApi({
      "GET /api/admin/admins": [admin({}), other],
      "DELETE /api/admin/admins/a2": { ...other, roles: [{ key: "viewer", name: "Viewer" }] },
    })
    renderAdmin(<AdminsPage />)
    expect(await screen.findByText("Ops Admin")).toBeInTheDocument()
    expect(screen.getByText("Protected")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: /Revoke/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole("button", { name: /Revoke/ }))
    await userEvent.click(await screen.findByRole("button", { name: "Revoke access" }))
    await waitFor(() => expect(api.find("DELETE", "/api/admin/admins/a2")).toHaveLength(1))
  })
})

const tool = (over: Partial<McpTool>): McpTool => ({
  id: null,
  name: "search_tenders",
  title: "Search tenders",
  description: "Find published tenders.",
  source: "builtin",
  input_schema: { type: "object", properties: { query: { type: "string" } } },
  read_only: true,
  enabled: true,
  required_permission: "tender.view",
  service: null,
  method: null,
  path_template: null,
  query_params: [],
  created_by_email: null,
  updated_at: null,
  ...over,
})

describe("ToolsPage", () => {
  it("toggles a built-in tool and shows connection details", async () => {
    const api = mockApi({
      "GET /api/mcp-tools": [tool({})],
      "PATCH /api/mcp-tools/builtin/search_tenders": tool({ enabled: false }),
      "GET /api/mcp-tools/connection-info": {
        mcp_url: "http://localhost:9000/mcp",
        claude_desktop_config: { mcpServers: { tenderhub: { url: "http://localhost:9000/mcp" } } },
        claude_code_command: "claude mcp add --transport http tenderhub http://localhost:9000/mcp",
      },
    })
    renderAdmin(<ToolsPage />)
    await userEvent.click(await screen.findByRole("switch", { name: "Disable search_tenders" }))
    await waitFor(() => expect(api.find("PATCH", "/api/mcp-tools/builtin/search_tenders")[0]?.body).toEqual({ enabled: false }))
    expect(await screen.findByText(/claude mcp add --transport http/)).toBeInTheDocument()
    expect(screen.getByText("Read-only")).toBeInTheDocument()
  })
})
