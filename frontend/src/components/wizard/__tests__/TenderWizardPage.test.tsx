import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Route, Routes } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import TenderWizardPage from "@/pages/manage/TenderWizardPage"
import { renderWithProviders } from "@/test/utils"

import { mockApi } from "./mockApi"

vi.mock("@/lib/auth", async () => {
  const { AUTH: auth } = await import("./mockApi")
  return { useAuth: () => auth }
})

afterEach(() => vi.unstubAllGlobals())

const STATES = [
  { code: "MH", name: "Maharashtra", kind: "state", region: "West", tile_x: 0, tile_y: 0, capital: "Mumbai", districts: ["Thane", "Pune"] },
]
const DOMAINS = [{ key: "civil", name: "Civil works", icon: "hammer", categories: ["Roads", "Buildings"] }]

function tender(over: Record<string, unknown> = {}) {
  return {
    id: "t-1",
    reference_no: "PWD/2026/001",
    title: "Supply of school desks",
    status: "draft",
    tags: [],
    eligibility: [],
    boq: [],
    cover_details: [],
    covers: 2,
    evaluation_method: "l1",
    emd_type: "fixed",
    mii_class_required: "none",
    documents: [],
    corrigenda: [],
    ...over,
  }
}

function renderWizard(route = "/manage/tenders/new") {
  return renderWithProviders(
    <Routes>
      <Route path="/manage/tenders/new" element={<TenderWizardPage />} />
      <Route path="/manage/tenders/:id/edit" element={<TenderWizardPage />} />
      <Route path="/tenders/:id" element={<p>Tender page</p>} />
    </Routes>,
    { route },
  )
}

const baseRoutes = {
  "GET /api/meta/states": STATES,
  "GET /api/meta/domains": DOMAINS,
  "GET /api/documents": [],
}

describe("TenderWizardPage", () => {
  it("blocks Next until the title is valid, then creates the draft and moves on", async () => {
    const api = mockApi({ ...baseRoutes, "POST /api/tenders": (c: { body: unknown }) => tender(c.body as Record<string, unknown>), "GET /api/tenders/t-1": tender() })
    const user = userEvent.setup()
    renderWizard()

    expect(await screen.findByRole("heading", { name: "Basics" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /next/i }))
    expect(await screen.findByText("Title must be at least 5 characters")).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === "POST")).toBe(false)

    await user.type(screen.getByLabelText(/tender title/i), "Supply of school desks")
    await user.click(screen.getByRole("button", { name: /next/i }))

    await waitFor(() => expect(api.calls.some((c) => c.method === "POST" && c.path === "/api/tenders")).toBe(true))
    const post = api.calls.find((c) => c.method === "POST")!
    expect(post.body).toMatchObject({ title: "Supply of school desks", tender_type: "open", emd_type: "fixed" })
    expect(await screen.findByRole("heading", { name: "Location & authority" })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: /state/i })).toBeInTheDocument()
  })

  it("shows GFR date hints and rejects an opening before the submission end", async () => {
    mockApi({ ...baseRoutes, "GET /api/tenders/t-1": tender(), "PATCH /api/tenders/t-1": tender() })
    const user = userEvent.setup()
    renderWizard("/manage/tenders/t-1/edit?step=dates")
    expect(await screen.findByRole("heading", { name: "Critical dates" })).toBeInTheDocument()
    expect(screen.getByText("Set the bid submission end date.")).toBeInTheDocument()

    const end = screen.getByLabelText(/submission closes/i)
    await user.type(end, "2030-01-20T15:00")
    expect(await screen.findByText(/days to bid if published today/)).toBeInTheDocument()

    const opening = screen.getByLabelText(/technical bid opening/i)
    await user.type(opening, "2030-01-10T15:00")
    await user.click(screen.getByRole("button", { name: /next/i }))
    expect(await screen.findByText("Bid opening must be on or after submission end")).toBeInTheDocument()
  })

  it("maps publish_validation errors to steps on the review step", async () => {
    const api = mockApi({
      ...baseRoutes,
      "GET /api/tenders/t-1": tender(),
      "PATCH /api/tenders/t-1": tender(),
      "POST /api/tenders/t-1/publish": () =>
        new Response(
          JSON.stringify({
            error: {
              code: "publish_validation",
              message: "Fix these first",
              details: [{ field: "covers", message: "Server says covers are wrong" }],
              request_id: "r",
            },
          }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        ),
    })
    const user = userEvent.setup()
    renderWizard("/manage/tenders/t-1/edit?step=review")
    expect(await screen.findByRole("heading", { name: "Review & publish" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /publish tender/i }))
    await user.click(await screen.findByRole("button", { name: "Publish" }))
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/tenders/t-1/publish")).toBe(true))
    expect(await screen.findByText("Server says covers are wrong")).toBeInTheDocument()
  })

  it("shows published tenders read-only with a corrigendum link", async () => {
    mockApi({ ...baseRoutes, "GET /api/tenders/t-1": tender({ status: "published" }) })
    renderWizard("/manage/tenders/t-1/edit")
    expect(await screen.findByText(/can't be edited here/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /issue corrigendum/i })).toHaveAttribute("href", "/manage/tenders?corrigendum=t-1")
  })
})

describe("TenderWizardPage and the UI agent", () => {
  it("lets the agent fill the form through its validation, move steps and create the draft", async () => {
    const { agentRegistry } = await import("@/agent/registry")
    const executor = await import("@/agent/executor")
    const runAction = async (name: string, args: Record<string, unknown>) => {
      let out: Awaited<ReturnType<typeof executor.runAction>> | undefined
      await act(async () => {
        out = await executor.runAction(name, args)
      })
      return out!
    }
    const { AgentBridge } = await import("@/agent/AgentBridge")
    const { setRunManifest } = await import("@/agent/runtime")
    const { TENDER_WIZARD_FIELDS } = await import("@/agent/forms")
    setRunManifest({
      app: "tenderhub",
      routes: [
        { id: "manage.tenders.new", path: "/manage/tenders/new", title: "New tender" },
        { id: "manage.tenders.id.edit", path: "/manage/tenders/:id/edit", title: "Edit tender" },
      ],
      forms: [{ id: "tender_wizard", title: "Tender wizard", route_ids: ["manage.tenders.new"], fields: TENDER_WIZARD_FIELDS }],
      actions: [],
    })
    const api = mockApi({ ...baseRoutes, "POST /api/tenders": (c: { body: unknown }) => tender(c.body as Record<string, unknown>), "GET /api/tenders/t-1": tender() })
    renderWithProviders(
      <>
        <Routes>
          <Route path="/manage/tenders/new" element={<TenderWizardPage />} />
          <Route path="/manage/tenders/:id/edit" element={<TenderWizardPage />} />
        </Routes>
        <AgentBridge />
      </>,
      { route: "/manage/tenders/new" },
    )
    expect(await screen.findByRole("heading", { name: "Basics" })).toBeInTheDocument()
    expect(agentRegistry.form("tender_wizard")).toBeDefined()
    expect(agentRegistry.actionIds()).toEqual(["tender.goto_step", "tender.next", "tender.publish", "tender.save_draft"])

    const short = await runAction("fill_form", { form_id: "tender_wizard", values: { title: "Desk" } })
    expect(short.errors).toEqual({ title: "Title must be at least 5 characters" })
    expect(await runAction("press", { action_id: "tender.next" })).toMatchObject({ ok: false, error: "failed" })
    expect(api.calls.some((c) => c.method === "POST")).toBe(false)

    expect(await runAction("fill_form", { form_id: "tender_wizard", values: { title: "Supply of school desks" } })).toMatchObject({ errors: {} })
    const filled = await runAction("fill_form", {
      form_id: "tender_wizard",
      values: { state_code: "MH", district: "Pune", estimated_value: "₹12,00,000" },
    })
    expect(filled).toMatchObject({ ok: true, errors: {} })
    // None of these fields are on this step: the wizard shows the first one's step.
    expect(await screen.findByRole("heading", { name: "Location & authority" })).toBeInTheDocument()

    expect(await runAction("press", { action_id: "tender.goto_step", args: { step: "nope" } })).toMatchObject({ ok: false })
    const saved = await runAction("press", { action_id: "tender.save_draft" })
    expect(saved).toMatchObject({ ok: true, path: "/manage/tenders/t-1/edit", detail: { tender_id: "t-1" } })
    const post = api.calls.find((c) => c.method === "POST" && c.path === "/api/tenders")!
    expect(post.body).toMatchObject({ title: "Supply of school desks", state_code: "MH", district: "Pune", estimated_value: 1200000 })
    setRunManifest(null)
  })
})
