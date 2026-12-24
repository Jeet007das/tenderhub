import { describe, expect, it } from "vitest"

import {
  boqTotals,
  computeEmd,
  dateHints,
  emdRatio,
  emptyTender,
  fromTender,
  parseTsv,
  publishIssues,
  stepForField,
  tenderSchema,
  toPayload,
  type TenderFormValues,
} from "./schema"
import type { TenderDetail } from "@/lib/types"

const NOW = new Date("2026-03-01T10:00:00Z")
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString()

function complete(over: Partial<TenderFormValues> = {}): TenderFormValues {
  return {
    ...emptyTender(),
    title: "Construction of community hall at Thane",
    description: "Civil works including RCC frame structure.",
    procurement_category: "works",
    tender_type: "open",
    form_of_contract: "item_rate",
    state_code: "MH",
    district: "Thane",
    domain_key: "civil-works",
    category: "Buildings",
    contact_email: "works@example.gov.in",
    estimated_value: 10_000_000,
    emd_amount: 250_000,
    bid_validity_days: 90,
    bid_submission_end: days(25),
    bid_opening_at: days(26),
    prebid_meeting_at: days(7),
    ...over,
  }
}

const errorPaths = (v: TenderFormValues) => {
  const r = tenderSchema.safeParse(v)
  return r.success ? [] : r.error.issues.map((i) => i.path.join("."))
}

describe("tenderSchema cross-field rules", () => {
  it("accepts a complete, consistent tender", () => {
    expect(errorPaths(complete())).toEqual([])
  })

  it("rejects opening before submission end and a pre-bid after it", () => {
    const paths = errorPaths(complete({ bid_opening_at: days(20), prebid_meeting_at: days(30) }))
    expect(paths).toContain("bid_opening_at")
    expect(paths).toContain("prebid_meeting_at")
  })

  it("still runs cross-field checks when another field is invalid", () => {
    const paths = errorPaths(complete({ title: "abc", bid_opening_at: days(1) }))
    expect(paths).toContain("title")
    expect(paths).toContain("bid_opening_at")
  })

  it("requires QCBS weights to sum to 100 with technical at most 80", () => {
    expect(errorPaths(complete({ evaluation_method: "qcbs", tech_weight: 70, fin_weight: 20 }))).toContain("fin_weight")
    expect(errorPaths(complete({ evaluation_method: "qcbs", tech_weight: 90, fin_weight: 10 }))).toContain("tech_weight")
    expect(errorPaths(complete({ evaluation_method: "qcbs", tech_weight: 80, fin_weight: 20 }))).toEqual([])
  })

  it("validates PIN code and email formats but allows them empty", () => {
    expect(errorPaths(complete({ pincode: "4006" }))).toContain("pincode")
    expect(errorPaths(complete({ contact_email: "nope" }))).toContain("contact_email")
    expect(errorPaths(complete({ pincode: "", contact_email: "" }))).toEqual([])
  })
})

describe("dateHints (GFR)", () => {
  it("needs 21 days for open tenders and 28 for global ones", () => {
    const open = dateHints(complete({ bid_submission_end: days(22) }), NOW)
    expect(open.find((h) => h.field === "bid_submission_end")?.level).toBe("ok")
    const global = dateHints(complete({ tender_type: "global", bid_submission_end: days(22), bid_opening_at: days(23) }), NOW)
    const hint = global.find((h) => h.field === "bid_submission_end")
    expect(hint?.level).toBe("error")
    expect(hint?.text).toMatch(/28/)
  })

  it("needs 7 days for the other tender types, as the server does", () => {
    const rfq = dateHints(complete({ tender_type: "rfq", bid_submission_end: days(8), bid_opening_at: days(9) }), NOW)
    expect(rfq.find((h) => h.field === "bid_submission_end")?.level).toBe("ok")
    const tooSoon = dateHints(complete({ tender_type: "rfq", bid_submission_end: days(5), bid_opening_at: days(6) }), NOW)
    expect(tooSoon.find((h) => h.field === "bid_submission_end")?.text).toMatch(/at least 7/)
  })
})

describe("publishIssues", () => {
  it("lists missing required fields mapped to their steps", () => {
    const issues = publishIssues({ ...emptyTender(), title: "Supply of desks" }, NOW)
    const byField = Object.fromEntries(issues.map((i) => [i.field, i.step]))
    expect(byField.state_code).toBe("location")
    expect(byField.bid_submission_end).toBe("dates")
    expect(byField.estimated_value).toBe("fees")
    expect(byField.description).toBe("basics")
  })

  it("asks for everything the server needs to publish", () => {
    const fields = publishIssues(
      complete({ district: null, category: null, form_of_contract: null, contact_email: "" }),
      NOW,
    ).map((i) => i.field)
    expect(fields).toEqual(expect.arrayContaining(["district", "category", "form_of_contract", "contact_email"]))
  })

  it("is empty for a ready tender, and flags a short bid window", () => {
    expect(publishIssues(complete(), NOW)).toEqual([])
    const short = publishIssues(complete({ bid_submission_end: days(10), bid_opening_at: days(11) }), NOW)
    expect(short.some((i) => i.step === "dates")).toBe(true)
  })

  it("accepts a bid-securing declaration instead of EMD", () => {
    expect(publishIssues(complete({ emd_amount: null, bid_securing_declaration: true }), NOW)).toEqual([])
    expect(publishIssues(complete({ emd_amount: null }), NOW).map((i) => i.field)).toContain("emd_amount")
  })
})

describe("stepForField", () => {
  it("maps nested server paths to steps", () => {
    expect(stepForField("boq.2.quantity")).toBe("boq")
    expect(stepForField("eligibility[0].description")).toBe("eligibility")
    expect(stepForField("tech_weight")).toBe("evaluation")
    expect(stepForField("something_else")).toBe("review")
  })
})

describe("money helpers", () => {
  it("totals BOQ lines with GST", () => {
    const t = boqTotals([
      { quantity: 10, estimated_rate: 100, gst_pct: 18 },
      { quantity: 2.5, estimated_rate: 40, gst_pct: 12 },
      { quantity: null, estimated_rate: 99, gst_pct: 18 },
    ])
    expect(t).toEqual({ subtotal: 1100, gst: 192, total: 1292 })
  })

  it("computes EMD from a percentage and checks the 2–5% band", () => {
    const v = { emd_type: "percentage" as const, emd_percentage: 2.5, emd_amount: null, estimated_value: 4_000_000 }
    expect(computeEmd(v)).toBe(100_000)
    expect(emdRatio(v)).toEqual({ pct: 2.5, ok: true })
    expect(emdRatio({ ...v, emd_type: "fixed", emd_amount: 400_000 })).toEqual({ pct: 10, ok: false })
  })
})

describe("parseTsv", () => {
  it("parses rows with and without item codes and skips headers", () => {
    const rows = parseTsv(
      "Code\tDescription\tUnit\tQty\tRate\tGST\nC-1\tExcavation\tCum\t1,200\t185\t18\nPCC 1:4:8\tCum\t300\t₹5,200\n",
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ line_no: 1, item_code: "C-1", description: "Excavation", quantity: 1200, estimated_rate: 185, gst_pct: 18 })
    expect(rows[1]).toMatchObject({ line_no: 2, item_code: "", description: "PCC 1:4:8", unit: "Cum", quantity: 300, estimated_rate: 5200, gst_pct: 18 })
  })

  it("numbers appended rows after existing ones", () => {
    expect(parseTsv("Desks\tNos\t10\t2500", 5)[0].line_no).toBe(5)
  })
})

describe("payload mapping", () => {
  it("round-trips through fromTender and nulls empty strings", () => {
    const v = complete({
      city: "",
      boq: [{ line_no: 9, item_code: "", description: " Desk ", unit: "Nos", quantity: 2, estimated_rate: 50, gst_pct: 18 }],
      emd_type: "percentage",
      emd_percentage: 2,
    })
    const p = toPayload(v)
    expect(p.city).toBeNull()
    expect(p.emd_amount).toBe(200_000)
    expect(p.boq?.[0]).toMatchObject({ line_no: 1, item_code: null, description: "Desk", amount: 100 })
    expect(p.tech_weight).toBeNull()
    const back = fromTender({ ...(p as unknown as TenderDetail), id: "t1", eligibility: [], cover_details: [] })
    expect(back.city).toBe("")
    expect(back.boq[0].description).toBe("Desk")
    expect(back.cover_details).toHaveLength(2)
  })

  it("never sends the reference number, which the server generates", () => {
    expect(toPayload(complete({ reference_no: "THN/2026/42" }))).not.toHaveProperty("reference_no")
  })
})
