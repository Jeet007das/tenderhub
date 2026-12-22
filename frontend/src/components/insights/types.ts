// Response shapes for /api/metrics/* (docs/API_CONTRACT.md §5). Kept here so lib/types stays owned by the shell.
import type { TenderCard, UUID } from "@/lib/types"

export interface OverviewMetrics {
  active_tenders: number
  active_value: number
  closing_this_week: number
  published_this_month: number
  published_last_month: number
  awarded_value_ytd: number
  avg_bids_per_tender: number
  total_tenders: number
  states_covered: number
  trend: { month: string; published: number; value: number }[]
  my?: Record<string, number | null> | null
}

export interface StateMetric {
  state_code: string
  state_name: string
  region: string
  tile_x: number
  tile_y: number
  count: number
  active: number
  value: number
}

export interface DomainMetric {
  domain_key: string
  domain_name: string
  icon: string
  count: number
  active: number
  value: number
}

export interface TimelinePoint {
  month: string
  published: number
  awarded: number
  value: number
}

export interface StatusCount {
  status: string
  count: number
}

export interface TopBuyer {
  org_id: UUID | null
  org_name: string
  state_code: string | null
  count: number
  value: number
}

export interface ValueBand {
  band: string
  min: number | null
  max: number | null
  count: number
}

export interface MarketMetrics {
  awarded_count: number
  avg_discount_pct: number | null
  median_bids: number | null
  discount_distribution: { band: string; count: number }[]
  top_winners: { org_name: string; wins: number; value: number }[]
  competition_by_domain: { domain_key: string; domain_name: string; avg_bids: number }[]
  recent_awards: {
    tender_id: UUID
    reference_no: string
    title: string
    vendor_org_name: string | null
    amount: number | null
    estimated_value: number | null
    discount_pct: number | null
    awarded_at: string | null
  }[]
}

export interface BidderMetrics {
  submitted: number
  won: number
  lost: number
  pending: number
  win_rate: number | null
  value_won: number
  by_domain: { domain_key?: string; domain_name?: string; count?: number; won?: number; [k: string]: unknown }[]
  by_month: { month?: string; submitted?: number; won?: number; [k: string]: unknown }[]
}

export type ClosingSoon = TenderCard[]
