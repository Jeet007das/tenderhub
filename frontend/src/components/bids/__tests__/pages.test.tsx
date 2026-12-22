import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Route, Routes } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import { mockApi } from "@/components/wizard/__tests__/mockApi"
import DeveloperPage from "@/pages/developer/DeveloperPage"
import EvaluationWorkspacePage from "@/pages/evaluation/EvaluationWorkspacePage"
import ManageTendersPage from "@/pages/manage/ManageTendersPage"
import { renderWithProviders } from "@/test/utils"

vi.mock("@/lib/auth", async () => {
  const { AUTH } = await import("@/components/wizard/__tests__/mockApi")
  return { useAuth: () => AUTH }
})

afterEach(() => vi.unstubAllGlobals())

const card = (over: Record<string, unknown>) => ({
  id: "t-1",
  reference_no: "PWD/1",
  title: "Road resurfacing",
  state_code: "MH",
  state_name: "Maharashtra",
  district: "Thane",
  domain_name: "Civil",
  estimated_value: 25_000_000,
  bid_submission_end: "2030-01-01T10:00:00Z",
  status: "draft",
  bid_count: 0,
  tags: [],
  ...over,
})
const page = (items: unknown[], total = items.length) => ({ items, total, page: 1, page_size: 20 })

describe("ManageTendersPage", () => {
  it("lists tenders with status counts and deletes a draft after confirming", async () => {
    const api = mockApi({
      "GET /api/tenders/mine": (c: { query: URLSearchParams }) =>
        c.query.get("page_size") === "1" ? page([], c.query.get("status") === "draft" ? 3 : 7) : page([card({}), card({ id: "t-2", title: "Hospital wing", status: "published" })]),
      "DELETE /api/tenders/t-1": null,
    })
    const user = userEvent.setup()
    renderWithProviders(<ManageTendersPage />, { route: "/manage/tenders" })
    expect(await screen.findByText("Road resurfacing")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Road resurfacing" })).toHaveAttribute("href", "/manage/tenders/t-1/edit")
    expect(screen.getByRole("link", { name: "Hospital wing" })).toHaveAttribute("href", "/tenders/t-2")
    await waitFor(() => expect(screen.getByRole("tab", { name: /drafts/i })).toHaveTextContent("3"))

    await user.click(screen.getByRole("button", { name: "Actions for Road resurfacing" }))
    await user.click(await screen.findByRole("menuitem", { name: /delete draft/i }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: "Delete draft" }))
    await waitFor(() => expect(api.calls.some((c) => c.method === "DELETE" && c.path === "/api/tenders/t-1")).toBe(true))
  })
})

describe("DeveloperPage", () => {
  it("reveals a new token once and builds MCP snippets when connection-info is admin-only", async () => {
    const forbidden = () =>
      new Response(JSON.stringify({ error: { code: "forbidden", message: "No", details: null, request_id: "r" } }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      })
    const api = mockApi({
      "GET /api/tokens": [],
      "GET /api/mcp-tools/connection-info": forbidden,
      "GET /api/mcp-tools": [],
      "POST /api/tokens": { id: "k1", name: "Laptop", prefix: "th_pat_ab12", created_at: "2026-01-01T00:00:00Z", expires_at: null, last_used_at: null, token: "th_pat_ab12_SECRET" },
    })
    const user = userEvent.setup()
    renderWithProviders(<DeveloperPage />)
    expect(await screen.findByText(/claude mcp add --transport http tenderhub/)).toHaveTextContent(`${window.location.origin}/mcp`)

    await user.click(screen.getByRole("button", { name: /new token/i }))
    await user.type(await screen.findByLabelText(/^name/i), "Laptop")
    await user.click(screen.getByRole("button", { name: "Create token" }))
    expect(await screen.findByTestId("revealed-token")).toHaveTextContent("th_pat_ab12_SECRET")
    expect(screen.getByText("Copy it now. You won't see it again.")).toBeInTheDocument()
    const post = api.calls.find((c) => c.method === "POST")
    expect(post?.body).toEqual({ name: "Laptop", expires_in_days: 90 })
  })
})

describe("EvaluationWorkspacePage", () => {
  it("ranks opened financial bids with L1 and the MSE band", async () => {
    const ev = (q: boolean) => ({ qualified: q, tech_score: null, fin_score: null, total_score: null, rank: null, remarks: null, mse_preference_eligible: false })
    const bid = (id: string, name: string, amount: number, msme = false) => ({
      id,
      tender_id: "t-1",
      vendor_org_name: name,
      vendor_msme: msme,
      status: "technically_qualified",
      total_amount: amount,
      quoted_amount: amount,
      submitted_at: "2029-12-30T10:00:00Z",
      rank: null,
      technical: { compliance: [], experience_years: 5, turnover_cr: 3, similar_works: [], approach: null },
      evaluation: ev(true),
      financial: null,
      mse_preference_eligible: false,
    })
    mockApi({
      "GET /api/tenders/t-1": {
        id: "t-1",
        reference_no: "PWD/1",
        title: "Road resurfacing",
        status: "under_evaluation",
        financial_opened: true,
        evaluation_method: "l1",
        covers: 2,
        eligibility: [],
        boq: [],
        estimated_value: 1_000_000,
        mse_preference: true,
        tech_weight: null,
        fin_weight: null,
        min_tech_score: null,
        award: null,
        counts: { bids: 3 },
      },
      "GET /api/tenders/t-1/bids": [bid("b1", "Alpha Infra", 950_000), bid("b2", "Beta MSE Works", 1_050_000, true), bid("b3", "Gamma", 1_200_000)],
    })
    renderWithProviders(
      <Routes>
        <Route path="/evaluation/:tenderId" element={<EvaluationWorkspacePage />} />
      </Routes>,
      { route: "/evaluation/t-1" },
    )
    expect(await screen.findByText("Financial ranking")).toBeInTheDocument()
    await screen.findAllByText("Alpha Infra")
    const rows = screen.getAllByRole("row").filter((r) => within(r).queryByText(/^L\d$/))
    expect(within(rows[0]).getByText("Alpha Infra")).toBeInTheDocument()
    expect(within(rows[0]).getByText("L1")).toBeInTheDocument()
    expect(within(rows[1]).getByText("L1 + 15%")).toBeInTheDocument()
    expect(within(rows[2]).queryByText("L1 + 15%")).not.toBeInTheDocument()
    expect(within(rows[0]).getByRole("button", { name: /award/i })).toBeInTheDocument()
  })
})
