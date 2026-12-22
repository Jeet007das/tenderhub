import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { FALLBACK_ROLES } from "../constants"
import type { AdminUser, AuditEntry, Feature, PermissionGroup, Role } from "@/lib/types"
import AuditPage from "@/pages/admin/AuditPage"
import FeaturesPage from "@/pages/admin/FeaturesPage"
import RolesPage from "@/pages/admin/RolesPage"
import SystemPage from "@/pages/admin/SystemPage"
import UsersPage from "@/pages/admin/UsersPage"

import { mockApi, page, renderAdmin } from "./helpers"

afterEach(() => vi.unstubAllGlobals())

const user = (over: Partial<AdminUser>): AdminUser => ({
  id: "u1",
  email: "asha@buyer.test",
  full_name: "Asha Rao",
  status: "active",
  roles: [{ key: "procurement_officer", name: "Procurement officer" }],
  organization: { id: "o1", name: "PWD Maharashtra", type: "buyer" },
  designation: null,
  avatar_document_id: null,
  last_login_at: null,
  created_at: "2026-01-01T00:00:00Z",
  ...over,
})

describe("UsersPage", () => {
  it("lists users with roles, organisation and status", async () => {
    mockApi({
      "GET /api/admin/users": (c: { query: URLSearchParams }) =>
        c.query.get("page_size") === "1"
          ? page([], 7)
          : page([user({}), user({ id: "u2", email: "vik@vendor.test", full_name: "Vikram", status: "invited", roles: [{ key: "bidder", name: "Bidder" }], organization: null })]),
      "GET /api/admin/roles": FALLBACK_ROLES,
    })
    renderAdmin(<UsersPage />)
    expect(await screen.findByText("Asha Rao")).toBeInTheDocument()
    const row = screen.getByText("vik@vendor.test").closest("tr")!
    expect(within(row).getByText("Invited")).toBeInTheDocument()
    expect(within(row).getByText("Bidder")).toBeInTheDocument()
    expect(screen.getByText("PWD Maharashtra")).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: /Invite user/ })).toBeInTheDocument()
  })
})

const feature = (over: Partial<Feature>): Feature => ({
  key: "ai_chat",
  name: "AI assistant",
  description: "Chat with the assistant.",
  module: "AI",
  enabled: true,
  role_keys: [],
  updated_at: null,
  updated_by_email: null,
  ...over,
})

describe("FeaturesPage", () => {
  it("enables directly but confirms before disabling", async () => {
    const api = mockApi({
      "GET /api/admin/features": [feature({}), feature({ key: "separation_of_duties", name: "Separation of duties", module: "Bids", enabled: false })],
      "GET /api/admin/roles": FALLBACK_ROLES,
      "PATCH /api/admin/features/separation_of_duties": () => feature({ key: "separation_of_duties", name: "Separation of duties", module: "Bids", enabled: true }),
      "PATCH /api/admin/features/ai_chat": () => feature({ enabled: false }),
    })
    renderAdmin(<FeaturesPage />)
    await userEvent.click(await screen.findByRole("switch", { name: "Enable Separation of duties" }))
    await waitFor(() => expect(api.find("PATCH", "/api/admin/features/separation_of_duties")[0]?.body).toEqual({ enabled: true }))

    await userEvent.click(screen.getByRole("switch", { name: "Disable AI assistant" }))
    expect(await screen.findByText("Disable AI assistant?")).toBeInTheDocument()
    expect(api.find("PATCH", "/api/admin/features/ai_chat")).toHaveLength(0)
    await userEvent.click(screen.getByRole("button", { name: "Disable feature" }))
    await waitFor(() => expect(api.find("PATCH", "/api/admin/features/ai_chat")[0]?.body).toEqual({ enabled: false }))
    // The sidebar is refreshed after a feature change.
    await waitFor(() => expect(api.find("GET", "/api/me").length).toBeGreaterThan(0))
  })
})

describe("RolesPage", () => {
  const groups: PermissionGroup[] = [
    { module: "Tenders", permissions: [{ code: "tender.view", description: "View tenders" }, { code: "tender.create", description: "Create tenders" }] },
  ]
  const roles: Role[] = [
    { ...FALLBACK_ROLES[0], permissions: ["tender.view", "tender.create"] },
    { ...FALLBACK_ROLES[6], permissions: ["tender.view"], user_count: 4 },
  ]
  it("tracks unsaved changes per role and locks super admin", async () => {
    const api = mockApi({
      "GET /api/admin/roles": roles,
      "GET /api/admin/permissions": groups,
      "PATCH /api/admin/roles/viewer": (c: { body: unknown }) => ({ ...roles[1], ...(c.body as object) }),
    })
    renderAdmin(<RolesPage />)
    const cell = await screen.findByRole("checkbox", { name: "Viewer: tender.create" })
    expect(screen.getByRole("checkbox", { name: "Super administrator: tender.create" })).toBeDisabled()
    await userEvent.click(cell)
    const save = await screen.findByRole("button", { name: /Save \(1 change\)/ })
    await userEvent.click(save)
    await waitFor(() => expect(api.find("PATCH", "/api/admin/roles/viewer")[0]?.body).toEqual({ permissions: ["tender.create", "tender.view"] }))
  })
})

describe("SystemPage", () => {
  it("summarises service health", async () => {
    mockApi({
      "GET /api/system/health": {
        services: [
          { name: "identity", url: "http://localhost:9001", status: "up", latency_ms: 12, checks: { db: true, redis: true } },
          { name: "ai", url: "http://localhost:9004", status: "down", latency_ms: null, checks: null },
        ],
      },
    })
    renderAdmin(<SystemPage />)
    expect(await screen.findByText("1 of 2 services down")).toBeInTheDocument()
    expect(within(screen.getByTestId("service-identity")).getByText("Up")).toBeInTheDocument()
    expect(within(screen.getByTestId("service-ai")).getByText("Service unreachable.")).toBeInTheDocument()
  })
})

describe("AuditPage", () => {
  it("opens an entry with a before/after diff", async () => {
    const entry: AuditEntry = {
      id: "a1",
      at: "2026-12-01T10:00:00Z",
      actor_id: "me-1",
      actor_email: "root@tenderhub.test",
      action: "feature.update",
      entity_type: "feature",
      entity_id: "ai_chat",
      summary: "Disabled AI assistant",
      before: { enabled: true, role_keys: [] },
      after: { enabled: false, role_keys: [] },
      ip: "127.0.0.1",
      user_agent: "vitest",
    }
    mockApi({
      "GET /api/admin/audit": page([entry]),
      "GET /api/admin/audit/facets": { actions: ["feature.update"], entity_types: ["feature"] },
    })
    renderAdmin(<AuditPage />)
    await userEvent.click(await screen.findByText("Disabled AI assistant"))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("1 of 2 fields changed")).toBeInTheDocument()
    expect(within(dialog).getByText("127.0.0.1")).toBeInTheDocument()
  })
})
