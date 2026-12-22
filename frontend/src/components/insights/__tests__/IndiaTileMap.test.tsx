import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { IndiaTileMap } from "@/components/insights/IndiaTileMap"
import { renderWithProviders } from "@/test/utils"

import { META_ROUTES, mockFetch } from "./helpers"

afterEach(() => vi.unstubAllGlobals())

describe("IndiaTileMap", () => {
  it("draws one labelled tile per state, placed on the 9×7 grid", async () => {
    mockFetch(META_ROUTES)
    renderWithProviders(<IndiaTileMap values={{ MH: 120, KA: 30 }} metricLabel="Open tenders" />)
    const mh = await screen.findByRole("listitem", { name: /Maharashtra: 120 open tenders/ })
    expect(mh).toHaveStyle({ gridColumnStart: "3", gridRowStart: "5" })
    expect(screen.getByRole("listitem", { name: /Delhi: 0 open tenders/ })).toBeInTheDocument()
    expect(screen.getAllByRole("listitem")).toHaveLength(3)
  })

  it("calls onSelect with the state code", async () => {
    mockFetch(META_ROUTES)
    const onSelect = vi.fn()
    renderWithProviders(<IndiaTileMap values={{ MH: 1 }} onSelect={onSelect} />)
    await userEvent.click(await screen.findByRole("listitem", { name: /Karnataka/ }))
    expect(onSelect).toHaveBeenCalledWith("KA")
  })
})
