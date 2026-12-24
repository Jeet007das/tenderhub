import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { AgentRunOut, AgentSessionRow, AuditEntry } from "@/lib/types"
import AgentSessionsPage from "@/pages/admin/AgentSessionsPage"
import AuditPage from "@/pages/admin/AuditPage"

import { mockApi, page, renderAdmin } from "./helpers"

afterEach(() => vi.unstubAllGlobals())

const RUN: AgentRunOut = {
  id: "7a1b2c3d-0000-4000-8000-000000000001",
  chat_id: "c-1",
  user_id: "u-9",
  user_email: "asha@buyer.test",
  session_id: "as-1",
  tab_id: "tab-1234567890",
  message: "Create a draft road tender in Pune",
  status: "waiting",
  plan: {
    summary: "Open the wizard and fill the basics",
    steps: [{ id: "s1", action: "navigate", label: "Open New tender", reason: "", risk: "low", status: "done" }],
  },
  answer: "",
  cost: { usd: 0.01234, input_tokens: 4000, output_tokens: 300, models: ["gpt-4o-mini"] },
  models: { planner: "gpt-4o-mini" },
  error_code: null,
  started_at: "2026-12-23T09:00:00Z",
  finished_at: null,
}

const SESSION: AgentSessionRow = {
  id: "as-1",
  user_id: "u-9",
  user_email: "asha@buyer.test",
  sid: "sid-1",
  tab_id: "tab-1234567890",
  verified_at: "2026-12-23T08:59:00Z",
  last_seen_at: "2026-12-23T09:01:00Z",
  ended_at: null,
  end_reason: null,
  runs: 3,
  cost_usd: 0.05,
  user_agent: "Mozilla/5.0",
}

describe("AgentSessionsPage", () => {
  it("shows today's numbers, runs with their timeline, and cancels a waiting run", async () => {
    const api = mockApi({
      "GET /api/ai/agent/admin/summary": { active_sessions: 2, runs_today: 14, cost_today_usd: 0.4321, failures_today: 1, blocked_users: 0 },
      "GET /api/ai/agent/admin/sessions": [SESSION],
      "GET /api/ai/agent/admin/runs": [RUN],
      [`GET /api/ai/agent/admin/runs/${RUN.id}`]: {
        ...RUN,
        steps: [
          { seq: 1, kind: "check", name: "guard", label: "Request is allowed", detail: {}, ok: true, duration_ms: 12, at: "2026-12-23T09:00:01Z" },
          { seq: 2, kind: "action", name: "navigate", label: "Opened New tender", detail: { route_id: "manage.tenders.new" }, ok: true, duration_ms: 400, at: "2026-12-23T09:00:02Z" },
        ],
      },
      [`POST /api/ai/agent/admin/runs/${RUN.id}/cancel`]: { ...RUN, status: "cancelled" },
    })
    const user = userEvent.setup()
    renderAdmin(<AgentSessionsPage />)

    expect(await screen.findByText("$0.4321")).toBeInTheDocument()
    expect(screen.getByText("14")).toBeInTheDocument()
    await user.click(await screen.findByText("Create a draft road tender in Pune"))

    const sheet = await screen.findByRole("dialog")
    expect(await within(sheet).findByText("Request is allowed")).toBeInTheDocument()
    expect(within(sheet).getByText("Opened New tender")).toBeInTheDocument()
    expect(within(sheet).getByText(/manage\.tenders\.new/)).toBeInTheDocument()
    expect(within(sheet).getByText(/\$0\.0123/)).toBeInTheDocument()

    await user.click(within(sheet).getByRole("button", { name: /Cancel run/ }))
    await user.click(await screen.findByRole("button", { name: "Cancel run" }))
    await waitFor(() => expect(api.find("POST", `/api/ai/agent/admin/runs/${RUN.id}/cancel`)).toHaveLength(1))
  })

  it("ends a session and blocks a user from the agent", async () => {
    const api = mockApi({
      "GET /api/ai/agent/admin/summary": { active_sessions: 1, runs_today: 0, cost_today_usd: 0, failures_today: 0, blocked_users: 0 },
      "GET /api/ai/agent/admin/sessions": [SESSION],
      "GET /api/ai/agent/admin/runs": [RUN],
      [`GET /api/ai/agent/admin/runs/${RUN.id}`]: { ...RUN, steps: [] },
      "POST /api/ai/agent/admin/sessions/as-1/end": { ...SESSION, ended_at: "2026-12-23T09:02:00Z" },
      "PUT /api/ai/agent/admin/blocks/u-9": { user_id: "u-9", blocked: true },
    })
    const user = userEvent.setup()
    renderAdmin(<AgentSessionsPage />)

    await user.click(await screen.findByRole("tab", { name: /Active sessions/ }))
    await user.click(await screen.findByRole("button", { name: "End session of asha@buyer.test" }))
    await user.click(await screen.findByRole("button", { name: "End session" }))
    await waitFor(() => expect(api.find("POST", "/api/ai/agent/admin/sessions/as-1/end")).toHaveLength(1))

    await user.click(screen.getByRole("tab", { name: "Runs" }))
    await user.click(await screen.findByText("Create a draft road tender in Pune"))
    const sheet = await screen.findByRole("dialog")
    await user.type(await within(sheet).findByLabelText("Reason for blocking"), "Testing limits")
    await user.click(within(sheet).getByRole("button", { name: /Block user/ }))
    await user.click(await screen.findByRole("button", { name: "Block" }))
    await waitFor(() => expect(api.find("PUT", "/api/ai/agent/admin/blocks/u-9")[0]?.body).toEqual({ blocked: true, reason: "Testing limits" }))
  })
})

describe("AuditPage and the UI agent", () => {
  it("marks changes the agent made for the actor", async () => {
    const entry: AuditEntry = {
      id: "a2",
      at: "2026-12-23T09:00:03Z",
      actor_id: "u-9",
      actor_email: "asha@buyer.test",
      action: "tender.create",
      entity_type: "tender",
      entity_id: "t-1",
      summary: "Created draft tender",
      before: null,
      after: null,
      ip: "127.0.0.1",
      user_agent: "vitest",
      via: "ui_agent",
      agent_run_id: RUN.id,
    }
    mockApi({
      "GET /api/admin/audit": page([entry, { ...entry, id: "a3", summary: "Edited by hand", via: null, agent_run_id: null }]),
      "GET /api/admin/audit/facets": { actions: [], entity_types: [] },
    })
    renderAdmin(<AuditPage />)
    const row = (await screen.findByText("Created draft tender")).closest("tr")!
    expect(within(row).getByText(/via UI agent · run 7a1b2c3d/)).toBeInTheDocument()
    const manual = screen.getByText("Edited by hand").closest("tr")!
    expect(within(manual).queryByText(/via UI agent/)).not.toBeInTheDocument()
  })
})
