import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Route, Routes } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { AppNotification, SavedSearch, TenderDetail } from "@/lib/types"
import NotificationsPage from "@/pages/notifications/NotificationsPage"
import SavedSearchesPage from "@/pages/tenders/SavedSearchesPage"
import TenderDetailPage from "@/pages/tenders/TenderDetailPage"
import { renderWithProviders } from "@/test/utils"

import { META_ROUTES, authValue, me, mockFetch, tender } from "./helpers"

const auth = vi.hoisted(() => ({ value: null as unknown }))
vi.mock("@/lib/auth", () => ({ useAuth: () => auth.value }))

afterEach(() => vi.unstubAllGlobals())

const detail = (over: Partial<TenderDetail> = {}): TenderDetail => ({
  ...tender(),
  description: "Resurface 12 km of the ring road.",
  department: "Roads",
  inviting_authority_name: "Executive Engineer",
  inviting_authority_address: null,
  city: "Pune",
  pincode: "411001",
  form_of_contract: "item_rate",
  covers: 2,
  cover_details: [],
  evaluation_method: "l1",
  tech_weight: null,
  fin_weight: null,
  min_tech_score: null,
  reverse_auction: false,
  tender_fee: 5000,
  tender_fee_exempt_allowed: true,
  emd_type: "fixed",
  emd_percentage: null,
  bid_securing_declaration: false,
  performance_security_pct: 5,
  bid_validity_days: 90,
  period_of_work_days: 180,
  mse_preference: true,
  mii_class_required: "none",
  startup_relaxation: false,
  min_turnover_cr: 10,
  min_experience_years: 5,
  similar_work_value_cr: 2,
  eligibility: [{ id: "e1", type: "financial", description: "Average turnover of ₹10 Cr", mandatory: true }],
  doc_download_start: null,
  doc_download_end: null,
  clarification_start: null,
  clarification_end: null,
  bid_submission_start: null,
  bid_opening_at: null,
  prebid_meeting_at: null,
  prebid_meeting_place: null,
  bid_opening_place: null,
  contact_name: "R. Patil",
  contact_email: "ee@pwd.test",
  contact_phone: null,
  boq: [{ line_no: 1, item_code: "R-1", description: "Bitumen", unit: "MT", quantity: 10, estimated_rate: 50000, gst_pct: 18 }],
  documents: [],
  corrigenda: [],
  award: null,
  counts: { bids: 3, clarifications: 0, watchers: 9, views: 120 },
  viewer: { is_watched: false, my_bid: null, can_edit: false, can_publish: false, can_bid: true, can_evaluate: false },
  created_by: null,
  created_by_name: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  version: 1,
  financial_opened: false,
  ...over,
})

describe("TenderDetailPage", () => {
  it("shows the hero and starts a bid, then opens it", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({
      ...META_ROUTES,
      "GET /api/tenders/t1": detail(),
      "POST /api/tenders/t1/bids": { id: "b9" },
    })
    renderWithProviders(
      <Routes>
        <Route path="/tenders/:id" element={<TenderDetailPage />} />
        <Route path="/bids/:id" element={<p>Bid workspace</p>} />
      </Routes>,
      { route: "/tenders/t1" },
    )
    expect(await screen.findByRole("heading", { name: "Resurfacing of Pune ring road" })).toBeInTheDocument()
    expect(screen.getByRole("timer")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Edit/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: /Prepare bid/ }))
    expect(await screen.findByText("Bid workspace")).toBeInTheDocument()
    expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/tenders/t1/bids")).toBe(true)
  })

  it("offers 'Open my bid' when a bid exists, and BOQ totals on its tab", async () => {
    auth.value = authValue(me())
    mockFetch({
      ...META_ROUTES,
      "GET /api/tenders/t1": detail({ viewer: { is_watched: true, my_bid: { id: "b1", status: "draft" }, can_edit: false, can_publish: false, can_bid: true, can_evaluate: false } }),
    })
    renderWithProviders(
      <Routes>
        <Route path="/tenders/:id" element={<TenderDetailPage />} />
      </Routes>,
      { route: "/tenders/t1?tab=boq" },
    )
    expect(await screen.findByRole("link", { name: /Open my bid/ })).toHaveAttribute("href", "/bids/b1")
    expect(screen.queryByRole("button", { name: /Prepare bid/ })).not.toBeInTheDocument()
    // 10 × 50,000 = 5 L subtotal; + 18% GST = 5.9 L
    expect(screen.getByText("Estimated total")).toBeInTheDocument()
    expect(screen.getAllByText(/5\.9\s?L/).length).toBeGreaterThan(0)
  })
})

describe("NotificationsPage", () => {
  const n = (over: Partial<AppNotification>): AppNotification => ({
    id: "n1",
    type: "deadline_reminder",
    title: "Bids close tomorrow",
    body: "Resurfacing of Pune ring road closes in 24 hours.",
    link: "/tenders/t1",
    read_at: null,
    created_at: new Date().toISOString(),
    ...over,
  })

  it("lists notifications and marks all as read", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({
      "GET /api/notifications": { items: [n({}), n({ id: "n2", title: "Welcome", type: "welcome", read_at: "2026-12-01T00:00:00Z" })], total: 2, page: 1, page_size: 20 },
      "GET /api/notifications/unread-count": { count: 1 },
      "POST /api/notifications/read-all": {},
    })
    renderWithProviders(<NotificationsPage />, { route: "/notifications" })
    expect(await screen.findByRole("button", { name: "Bids close tomorrow (unread)" })).toBeInTheDocument()
    expect(screen.getByText("Today")).toBeInTheDocument()
    const markAll = await screen.findByRole("button", { name: /Mark all read/ })
    await waitFor(() => expect(markAll).toBeEnabled())
    await userEvent.click(markAll)
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/notifications/read-all")).toBe(true))
  })

  it("asks only for unread items with the filter", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({
      "GET /api/notifications": { items: [], total: 0, page: 1, page_size: 20 },
      "GET /api/notifications/unread-count": { count: 0 },
    })
    renderWithProviders(<NotificationsPage />, { route: "/notifications?filter=unread" })
    expect(await screen.findByText("No unread notifications")).toBeInTheDocument()
    expect(calls.find((c) => c.url.pathname === "/api/notifications")?.url.searchParams.get("unread_only")).toBe("true")
  })
})

describe("SavedSearchesPage", () => {
  const saved: SavedSearch = {
    id: "s1",
    name: "Roads in Maharashtra",
    filters: { states: ["MH"], domains: ["civil_works"], q: "road" },
    alert_enabled: true,
    alert_frequency: "daily",
    created_at: "2026-11-01T00:00:00Z",
    last_alerted_at: null,
    new_matches: 4,
  }

  it("summarises filters, toggles alerts and runs the search", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({
      ...META_ROUTES,
      "GET /api/saved-searches": [saved],
      "PATCH /api/saved-searches/s1": { ...saved, alert_enabled: false },
    })
    renderWithProviders(
      <Routes>
        <Route path="/saved-searches" element={<SavedSearchesPage />} />
        <Route path="/tenders" element={<p>Explore results</p>} />
      </Routes>,
      { route: "/saved-searches" },
    )
    expect(await screen.findByText("Roads in Maharashtra")).toBeInTheDocument()
    expect(screen.getByText("4 new")).toBeInTheDocument()
    expect(await screen.findByText("Maharashtra")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("switch", { name: "Alerts for Roads in Maharashtra" }))
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ alert_enabled: false }))
    await userEvent.click(screen.getByRole("button", { name: /Run search/ }))
    expect(await screen.findByText("Explore results")).toBeInTheDocument()
  })
})
