// Ranking helpers for the evaluation workspace. The server ranks bids when financials open;
// these mirror its rules so the table can explain them and fill gaps (GFR 2017 / MSE Order 2012).
import type { BidForEvaluation } from "@/lib/types"

export interface RankedBid {
  bid: BidForEvaluation
  rank: number
  amount: number | null
  finScore: number | null
  techScore: number | null
  totalScore: number | null
  isL1: boolean
  /** MSE bidder quoting within L1 + 15%: eligible to match L1 under the MSE purchase preference. */
  mseBand: boolean
}

const round1 = (n: number) => Math.round(n * 10) / 10

export function bidAmount(b: Pick<BidForEvaluation, "total_amount" | "quoted_amount" | "financial">): number | null {
  return b.total_amount ?? b.financial?.total_amount ?? b.quoted_amount ?? b.financial?.quoted_amount ?? null
}

/**
 * Rank the technically qualified bids.
 * L1/LCS: lowest amount wins. QCBS: fin = lowest / quote × 100, total = tw·tech + fw·fin.
 * The server's own rank and scores win whenever it sent them.
 */
export function rankBids(
  bids: BidForEvaluation[],
  method: "l1" | "qcbs" | "lcs",
  weights: { tech: number | null; fin: number | null } = { tech: null, fin: null },
  msePreference = true,
): RankedBid[] {
  const qualified = bids.filter((b) => b.evaluation?.qualified !== false && b.status !== "withdrawn" && b.status !== "disqualified")
  const priced = qualified.filter((b) => bidAmount(b) != null)
  const lowest = priced.length ? Math.min(...priced.map((b) => bidAmount(b) as number)) : null
  const tw = (weights.tech ?? 70) / 100
  const fw = (weights.fin ?? 30) / 100

  const rows = qualified.map((b) => {
    const amount = bidAmount(b)
    const tech = b.evaluation?.tech_score ?? null
    const fin = b.evaluation?.fin_score ?? (amount && lowest ? round1((lowest / amount) * 100) : null)
    const total = b.evaluation?.total_score ?? (method === "qcbs" && fin != null && tech != null ? round1(tw * tech + fw * fin) : null)
    return { bid: b, amount, techScore: tech, finScore: fin, totalScore: total }
  })

  const key = (r: (typeof rows)[number]) => (method === "qcbs" ? -(r.totalScore ?? -Infinity) : (r.amount ?? Infinity))
  const sorted = [...rows].sort((a, b) => {
    const ra = a.bid.evaluation?.rank ?? a.bid.rank
    const rb = b.bid.evaluation?.rank ?? b.bid.rank
    if (ra != null && rb != null) return ra - rb
    return key(a) - key(b)
  })

  const l1Amount = method === "qcbs" ? null : (sorted[0]?.amount ?? null)
  return sorted.map((r, i) => {
    const rank = r.bid.evaluation?.rank ?? r.bid.rank ?? i + 1
    const serverMse = r.bid.mse_preference_eligible || r.bid.evaluation?.mse_preference_eligible
    const mseBand =
      msePreference &&
      rank !== 1 &&
      (serverMse || (r.bid.vendor_msme && l1Amount != null && r.amount != null && r.amount <= l1Amount * 1.15))
    return { ...r, rank, isL1: rank === 1, mseBand: Boolean(mseBand) }
  })
}
