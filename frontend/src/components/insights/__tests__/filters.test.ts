import { describe, expect, it } from "vitest"

import { activeFilterCount, bandFor, parseFilters, toQuery, toSearchParams } from "@/components/tenders/filters"
import { boqTotals, formatChangeValue } from "@/components/tenders/detail/utils"

describe("tender filters", () => {
  it("parses URL params with safe defaults", () => {
    const f = parseFilters(new URLSearchParams("q=road&states=MH,KA&min_value=1000000&emd_exempt=true&sort=bogus&page=0"))
    expect(f.q).toBe("road")
    expect(f.states).toEqual(["MH", "KA"])
    expect(f.min_value).toBe(1_000_000)
    expect(f.max_value).toBeNull()
    expect(f.emd_exempt).toBe(true)
    expect(f.mse_preference).toBe(false)
    expect(f.sort).toBe("relevance")
    expect(f.page).toBe(1)
  })

  it("serialises only active filters for the search API", () => {
    const f = parseFilters(new URLSearchParams("states=MH&domains=civil_works&sort=deadline&page=3"))
    expect(toQuery(f, 24)).toEqual({ states: ["MH"], domains: ["civil_works"], sort: "deadline", page: 3, page_size: 24 })
    expect(toQuery(parseFilters(new URLSearchParams()))).toEqual({})
  })

  it("round-trips saved-search filters into Explore URLs", () => {
    const params = toSearchParams({ q: "solar", states: ["GJ", "RJ"], emd_exempt: true, mse_preference: false, min_value: null })
    expect(params.toString()).toBe("q=solar&states=GJ%2CRJ&emd_exempt=true")
    const back = parseFilters(params)
    expect(back.states).toEqual(["GJ", "RJ"])
    expect(activeFilterCount(back)).toBe(3)
  })

  it("maps value ranges to bands", () => {
    expect(bandFor(10_000_000, 100_000_000)).toBe("1-10cr")
    expect(bandFor(null, 1_000_000)).toBe("lt10l")
    expect(bandFor(5, 6)).toBeNull()
  })
})

describe("tender detail helpers", () => {
  it("totals a BOQ with GST", () => {
    const t = boqTotals([
      { line_no: 1, item_code: null, description: "Cement", unit: "bag", quantity: 10, estimated_rate: 400, gst_pct: 18 },
      { line_no: 2, item_code: null, description: "Labour", unit: "day", quantity: 5, estimated_rate: 1000, gst_pct: 0, amount: 5000 },
    ])
    expect(t).toEqual({ subtotal: 9000, gst: 720, total: 9720 })
  })

  it("formats corrigendum values", () => {
    expect(formatChangeValue(null)).toBe("—")
    expect(formatChangeValue(true)).toBe("Yes")
    expect(formatChangeValue("2026-12-31")).toBe("31 Dec 2026")
    expect(formatChangeValue("plain text")).toBe("plain text")
  })
})
