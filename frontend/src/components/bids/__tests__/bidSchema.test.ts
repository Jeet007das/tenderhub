import { describe, expect, it } from "vitest"

import type { BidDetail, BidForEvaluation, TenderDetail } from "@/lib/types"

import { bidTotals, emptyBid, estimateOf, fromBid, submitIssues, toBidPayload, type BidFormValues } from "../bidSchema"
import { rankBids } from "../ranking"

const tender = {
  eligibility: [
    { id: "c1", type: "legal", description: "GST registration", mandatory: true },
    { id: "c2", type: "technical", description: "ISO 9001", mandatory: false },
  ],
  boq: [
    { line_no: 1, item_code: "A", description: "Desk", unit: "Nos", quantity: 10, estimated_rate: 2000, gst_pct: 18 },
    { line_no: 2, item_code: "B", description: "Chair", unit: "Nos", quantity: 20, estimated_rate: 500, gst_pct: 12 },
  ],
  emd_amount: 5000,
  emd_exempt_allowed: true,
  bid_securing_declaration: false,
  mii_class_required: "none",
  estimated_value: 40000,
} as unknown as TenderDetail

function ready(): BidFormValues {
  const v = emptyBid(tender)
  v.technical.compliance[0].complies = true
  v.financial.rates = [
    { line_no: 1, rate: 1800 },
    { line_no: 2, rate: 450 },
  ]
  v.emd = { mode: "bg", reference: "BG-77", bank: "SBI", amount: 5000, exemption_reason: "" }
  v.declarations.no_blacklisting = true
  v.declarations.accept_terms = true
  return v
}

describe("bidTotals", () => {
  it("prices each BOQ line and adds GST per line", () => {
    const t = bidTotals(tender.boq, ready().financial)
    expect(t.items).toEqual([
      { line_no: 1, rate: 1800, amount: 18000 },
      { line_no: 2, rate: 450, amount: 9000 },
    ])
    expect(t).toMatchObject({ quoted: 27000, gst: 4320, total: 31320, priced: 2 })
  })

  it("supports a lump-sum quote when the tender has no BOQ", () => {
    expect(bidTotals([], { rates: [], lump_sum: 100000, lump_gst_pct: 18 })).toMatchObject({ quoted: 100000, gst: 18000, total: 118000 })
  })

  it("estimates from the BOQ with GST, else from the estimated value", () => {
    expect(estimateOf(tender)).toBe(20000 * 1.18 + 10000 * 1.12)
    expect(estimateOf({ boq: [], estimated_value: 5 })).toBe(5)
  })
})

describe("submitIssues", () => {
  it("passes a complete bid", () => {
    expect(submitIssues(ready(), tender)).toEqual([])
  })

  it("flags unmet mandatory criteria, unpriced lines, EMD and declarations", () => {
    const v = emptyBid(tender)
    const fields = submitIssues(v, tender).map((i) => i.field)
    expect(fields).toEqual(
      expect.arrayContaining(["criterion:c1", "financial.rates", "emd.mode", "declarations.no_blacklisting", "declarations.accept_terms"]),
    )
    expect(fields).not.toContain("criterion:c2")
  })

  it("only allows exemption when the tender does, and then needs a reason", () => {
    const v = ready()
    v.emd = { ...v.emd, mode: "exempt", exemption_reason: "" }
    expect(submitIssues(v, tender).map((i) => i.field)).toEqual(["emd.exemption_reason"])
    expect(submitIssues(v, { ...tender, emd_exempt_allowed: false }).map((i) => i.message)).toContain(
      "This tender doesn't allow EMD exemption",
    )
  })

  it("enforces Make in India local content for Class-I tenders", () => {
    const v = ready()
    v.declarations.local_content_pct = 40
    expect(submitIssues(v, { ...tender, mii_class_required: "class_1" }).map((i) => i.field)).toEqual(["declarations.local_content_pct"])
  })
})

describe("payload mapping", () => {
  it("sends totals and drops EMD fields that don't apply to the mode", () => {
    const v = ready()
    v.emd = { mode: "online", reference: "UTR1", bank: "SBI", amount: 5000, exemption_reason: "x" }
    const p = toBidPayload(v, tender)
    expect(p.financial).toMatchObject({ quoted_amount: 27000, gst_amount: 4320, total_amount: 31320 })
    expect(p.emd).toEqual({ mode: "online", reference: "UTR1", bank: null, amount: 5000, exemption_reason: null })
  })

  it("aligns a stored bid with the tender's current criteria and lines", () => {
    const bid = {
      technical: { compliance: [{ criterion_id: "c2", complies: true, remarks: "ISO cert" }], experience_years: 5, turnover_cr: 2, similar_works: [], approach: null },
      financial: { items: [{ line_no: 2, rate: 400, amount: 8000 }], quoted_amount: 8000, gst_amount: 960, total_amount: 8960 },
      emd: { mode: "dd", reference: "DD1", bank: "HDFC", amount: 5000, exemption_reason: null },
      declarations: { mii_class: "none", local_content_pct: null, udyam_number: null, no_blacklisting: true, accept_terms: false },
    } as unknown as BidDetail
    const v = fromBid(bid, tender)
    expect(v.technical.compliance).toEqual([
      { criterion_id: "c1", complies: false, remarks: "" },
      { criterion_id: "c2", complies: true, remarks: "ISO cert" },
    ])
    expect(v.financial.rates).toEqual([
      { line_no: 1, rate: null },
      { line_no: 2, rate: 400 },
    ])
    expect(v.emd.mode).toBe("dd")
  })
})

const bid = (id: string, amount: number, over: Partial<BidForEvaluation> = {}): BidForEvaluation =>
  ({
    id,
    vendor_org_name: id,
    vendor_msme: false,
    status: "technically_qualified",
    total_amount: amount,
    quoted_amount: amount,
    rank: null,
    evaluation: { qualified: true, tech_score: null, fin_score: null, total_score: null, rank: null, remarks: null, mse_preference_eligible: false },
    mse_preference_eligible: false,
    ...over,
  }) as BidForEvaluation

describe("rankBids", () => {
  it("ranks L1 by lowest amount and flags MSEs within L1 + 15%", () => {
    const ranked = rankBids(
      [bid("A", 120), bid("B", 100), bid("C", 114, { vendor_msme: true }), bid("D", 116, { vendor_msme: true }), bid("X", 90, { status: "disqualified" })],
      "l1",
    )
    expect(ranked.map((r) => [r.bid.id, r.rank, r.isL1, r.mseBand])).toEqual([
      ["B", 1, true, false],
      ["C", 2, false, true],
      ["D", 3, false, false],
      ["A", 4, false, false],
    ])
  })

  it("scores QCBS with weights and ranks by the combined score", () => {
    const tech = (score: number) => ({ qualified: true, tech_score: score, fin_score: null, total_score: null, rank: null, remarks: null, mse_preference_eligible: false })
    const ranked = rankBids([bid("A", 100, { evaluation: tech(60) }), bid("B", 125, { evaluation: tech(95) })], "qcbs", { tech: 70, fin: 30 })
    // A: fin 100 → 0.7·60 + 0.3·100 = 72. B: fin 80 → 0.7·95 + 0.3·80 = 90.5
    expect(ranked.map((r) => [r.bid.id, r.totalScore])).toEqual([
      ["B", 90.5],
      ["A", 72],
    ])
  })

  it("prefers the server's rank when present", () => {
    const ranked = rankBids([bid("A", 100, { rank: 2 }), bid("B", 200, { rank: 1 })], "l1")
    expect(ranked[0].bid.id).toBe("B")
  })
})
