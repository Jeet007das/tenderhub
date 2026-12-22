import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { SearchResponse } from "@/lib/types"
import ExplorePage from "@/pages/tenders/ExplorePage"
import { renderWithProviders } from "@/test/utils"

import { META_ROUTES, authValue, me, mockFetch, tender } from "./helpers"

const auth = vi.hoisted(() => ({ value: null as unknown }))
vi.mock("@/lib/auth", () => ({ useAuth: () => auth.value }))

afterEach(() => vi.unstubAllGlobals())

const response = (over: Partial<SearchResponse> = {}): SearchResponse => ({
  items: [tender(), tender({ id: "t2", title: "Data centre for Bengaluru", state_code: "KA", state_name: "Karnataka", district: "Mysuru" })],
  total: 2,
  page: 1,
  page_size: 24,
  facets: {
    states: [
      { key: "MH", label: "Maharashtra", count: 1 },
      { key: "KA", label: "Karnataka", count: 1 },
    ],
    domains: [{ key: "civil_works", label: "Civil works", count: 2 }],
    statuses: [{ key: "published", label: "Published", count: 2 }],
    tender_types: [],
    procurement_categories: [],
  },
  ...over,
})

describe("ExplorePage", () => {
  it("searches with the URL filters and shows results and facet counts", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({ ...META_ROUTES, "GET /api/tenders/search": response() })
    renderWithProviders(<ExplorePage />, { route: "/tenders?q=road&states=MH&sort=deadline" })
    expect(await screen.findByRole("link", { name: "Data centre for Bengaluru" })).toBeInTheDocument()
    const search = calls.find((c) => c.url.pathname === "/api/tenders/search")!
    expect(search.url.searchParams.get("q")).toBe("road")
    expect(search.url.searchParams.get("states")).toBe("MH")
    expect(search.url.searchParams.get("sort")).toBe("deadline")
    expect(screen.getByRole("button", { name: "Remove filter Maharashtra" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeInTheDocument()
  })

  it("adds a state facet and refetches", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({ ...META_ROUTES, "GET /api/tenders/search": response() })
    renderWithProviders(<ExplorePage />, { route: "/tenders" })
    await screen.findByRole("link", { name: "Resurfacing of Pune ring road" })
    const filters = screen.getAllByRole("complementary", { name: "Filters" })[0]
    await userEvent.click(await within(filters).findByRole("checkbox", { name: /Karnataka/ }))
    await waitFor(() =>
      expect(calls.some((c) => c.url.pathname === "/api/tenders/search" && c.url.searchParams.get("states") === "KA")).toBe(true),
    )
  })

  it("shows an empty state and hides export without permission", async () => {
    auth.value = authValue(me({ permissions: ["tender.view"] }))
    mockFetch({ ...META_ROUTES, "GET /api/tenders/search": response({ items: [], total: 0 }) })
    renderWithProviders(<ExplorePage />, { route: "/tenders?q=zzz" })
    expect(await screen.findByText("No tenders match")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Export CSV/ })).not.toBeInTheDocument()
  })
})
