import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TenderGridCard, TenderListRow } from "@/components/tenders/TenderCard"
import { renderWithProviders } from "@/test/utils"

import { META_ROUTES, authValue, me, mockFetch, tender } from "./helpers"

const auth = vi.hoisted(() => ({ value: null as unknown }))
vi.mock("@/lib/auth", () => ({ useAuth: () => auth.value }))

afterEach(() => vi.unstubAllGlobals())

describe("TenderGridCard", () => {
  it("shows the key facts and links to the tender", async () => {
    auth.value = authValue(me())
    mockFetch(META_ROUTES)
    renderWithProviders(<TenderGridCard tender={tender()} />)
    const link = screen.getByRole("link", { name: "Resurfacing of Pune ring road" })
    expect(link).toHaveAttribute("href", "/tenders/t1")
    expect(screen.getByText("PWD Maharashtra")).toBeInTheDocument()
    expect(screen.getByText("Pune, Maharashtra")).toBeInTheDocument()
    expect(screen.getByText(/^\d+d left$/)).toBeInTheDocument()
    expect(await screen.findByText("Open tender")).toBeInTheDocument()
  })

  it("toggles the watchlist with POST /tenders/{id}/watch", async () => {
    auth.value = authValue(me())
    const calls = mockFetch({ ...META_ROUTES, "POST /api/tenders/t1/watch": { is_watched: true } })
    renderWithProviders(<TenderListRow tender={tender()} />)
    await userEvent.click(screen.getByRole("button", { name: "Add to watchlist" }))
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/tenders/t1/watch")).toBe(true))
    expect(await screen.findByRole("button", { name: "Remove from watchlist" })).toHaveAttribute("aria-pressed", "true")
  })

  it("hides the watch toggle when the watchlist feature is off", () => {
    auth.value = authValue(me({ features: { watchlist: false } }))
    mockFetch(META_ROUTES)
    renderWithProviders(<TenderGridCard tender={tender()} />)
    expect(screen.queryByRole("button", { name: /watchlist/ })).not.toBeInTheDocument()
  })
})
