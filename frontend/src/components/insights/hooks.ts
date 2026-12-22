import { useQuery } from "@tanstack/react-query"

import { http } from "@/lib/api"
import type { Recommendation, TenderCard } from "@/lib/types"

import type {
  BidderMetrics,
  DomainMetric,
  MarketMetrics,
  OverviewMetrics,
  StateMetric,
  StatusCount,
  TimelinePoint,
  TopBuyer,
  ValueBand,
} from "./types"

/** Optional filters every metrics endpoint accepts (ignored by the server where unsupported). */
export interface MetricFilters {
  states?: string[]
  domains?: string[]
  scope?: "all" | "mine"
}

const q = (f?: MetricFilters) => ({ states: f?.states ?? [], domains: f?.domains ?? [], scope: f?.scope })

export function useOverview(f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "overview", f],
    queryFn: () => http.get<OverviewMetrics>("/metrics/overview", q(f)),
    enabled,
  })
}

export function useByState(f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "by-state", f],
    queryFn: () => http.get<StateMetric[]>("/metrics/by-state", q(f)),
    enabled,
  })
}

export function useByDomain(f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "by-domain", f],
    queryFn: () => http.get<DomainMetric[]>("/metrics/by-domain", q(f)),
    enabled,
  })
}

export function useTimeline(months = 12, f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "timeline", months, f],
    queryFn: () => http.get<TimelinePoint[]>("/metrics/timeline", { months, ...q(f) }),
    enabled,
  })
}

export function useStatusCounts(f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "status", f],
    queryFn: () => http.get<StatusCount[]>("/metrics/status", q(f)),
    enabled,
  })
}

export function useClosingSoon(days = 7, limit = 8, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "closing-soon", days, limit],
    queryFn: () => http.get<TenderCard[]>("/metrics/closing-soon", { days, limit }),
    enabled,
  })
}

export function useTopBuyers(limit = 10, f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "top-buyers", limit, f],
    queryFn: () => http.get<TopBuyer[]>("/metrics/top-buyers", { limit, ...q(f) }),
    enabled,
  })
}

export function useValueDistribution(f?: MetricFilters, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "value-distribution", f],
    queryFn: () => http.get<ValueBand[]>("/metrics/value-distribution", q(f)),
    enabled,
  })
}

export function useMarket(domain?: string, state?: string, enabled = true) {
  return useQuery({
    queryKey: ["metrics", "market", domain, state],
    queryFn: () => http.get<MarketMetrics>("/metrics/market", { domain, state }),
    enabled,
  })
}

export function useBidderMetrics(enabled = true) {
  return useQuery({
    queryKey: ["metrics", "bidder"],
    queryFn: () => http.get<BidderMetrics>("/metrics/bidder"),
    enabled,
  })
}

export function useRecommendations(limit = 6, enabled = true) {
  return useQuery({
    queryKey: ["recommendations", limit],
    queryFn: () => http.get<Recommendation[]>("/recommendations", { limit }),
    enabled,
  })
}
