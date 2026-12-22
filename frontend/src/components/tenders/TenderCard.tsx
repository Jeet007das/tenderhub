import { Building2, Globe, MapPin, ShieldCheck, Sparkles, Users } from "lucide-react"
import { Link } from "react-router"

import { Icon } from "@/components/common/Icon"
import { TenderStatusBadge } from "@/components/common/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { formatDate, formatINR } from "@/lib/format"
import { useDomains } from "@/lib/queries"
import type { TenderCard as TenderCardType } from "@/lib/types"
import { cn } from "@/lib/utils"

import { DeadlineChip } from "./DeadlineChip"
import { useEnumLabel } from "./labels"
import { WatchButton } from "./WatchButton"

export function DomainGlyph({ domainKey, className }: { domainKey: string; className?: string }) {
  const domains = useDomains().data
  const icon = domains?.find((d) => d.key === domainKey)?.icon ?? "briefcase"
  return (
    <div
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary/15 to-chart-5/10 text-primary ring-1 ring-primary/10",
        className,
      )}
    >
      <Icon name={icon} className="size-5" />
    </div>
  )
}

export type TenderLike = TenderCardType & { score?: number; match_score?: number; reasons?: string[] }

interface CardProps {
  tender: TenderLike
  className?: string
}

/** Marks a tender imported from a CSV, usually a listing from another portal. */
export function SourceBadge({ tender }: { tender: Pick<TenderCardType, "source" | "source_portal"> }) {
  if (tender.source !== "import") return null
  return (
    <Badge variant="outline" className="gap-1 border-info/30 font-normal text-info">
      <Globe className="size-3" aria-hidden /> {tender.source_portal || "Imported"}
    </Badge>
  )
}

// The title link is stretched over the card (after:inset-0) so the watch button stays a sibling,
// never a button nested inside an anchor.
const STRETCH = "after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:outline-none"

/** Grid card for a tender: domain glyph, title, buyer, location, value and deadline. */
export function TenderGridCard({ tender, className }: CardProps) {
  const enumLabel = useEnumLabel()
  const match = tender.match_score ?? (tender.score !== undefined ? Math.round(tender.score * 100) : undefined)
  return (
    <Card
      data-testid="tender-card"
      className={cn(
        "group relative gap-3 p-4 card-hover has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <DomainGlyph domainKey={tender.domain_key} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <TenderStatusBadge status={tender.status} />
            {tender.status === "published" && <DeadlineChip deadline={tender.bid_submission_end} />}
            <SourceBadge tender={tender} />
          </div>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{tender.reference_no}</p>
        </div>
        <div className="relative z-10 -mt-1 -mr-1">
          <WatchButton tenderId={tender.id} watched={tender.is_watched} />
        </div>
      </div>
      <h3 className="line-clamp-2 min-h-10 font-heading text-[15px] leading-snug font-semibold group-hover:text-primary">
        <Link to={`/tenders/${tender.id}`} className={STRETCH}>
          {tender.title}
        </Link>
      </h3>
      {tender.summary && <p className="line-clamp-2 text-xs text-muted-foreground">{tender.summary}</p>}
      <div className="space-y-1.5 text-xs text-muted-foreground">
        <p className="flex items-center gap-1.5 truncate">
          <Building2 className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{tender.buyer_org_name}</span>
        </p>
        <p className="flex items-center gap-1.5 truncate">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{[tender.district, tender.state_name].filter(Boolean).join(", ")}</span>
        </p>
      </div>
      {match !== undefined && (
        <div className="space-y-1 rounded-lg bg-primary/5 p-2">
          <div className="flex items-center justify-between text-xs font-medium text-primary">
            <span className="flex items-center gap-1">
              <Sparkles className="size-3.5" aria-hidden /> Match
            </span>
            <span className="tabular">{match}%</span>
          </div>
          <Progress value={match} className="h-1" aria-label={`Match ${match}%`} />
          {tender.reasons?.[0] && <p className="line-clamp-1 text-[11px] text-muted-foreground">{tender.reasons[0]}</p>}
        </div>
      )}
      <div className="mt-auto flex items-end justify-between gap-2 border-t pt-3">
        <div>
          <p className="text-[11px] tracking-wide text-muted-foreground uppercase">Estimated value</p>
          <p className="font-heading text-lg font-bold tabular">{formatINR(tender.estimated_value)}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge variant="secondary" className="max-w-36 truncate font-normal">
            {tender.domain_name}
          </Badge>
          <span className="text-[11px] text-muted-foreground">
            {enumLabel("tender_types", tender.tender_type)}
          </span>
        </div>
      </div>
    </Card>
  )
}

/** Dense row for list view. */
export function TenderListRow({ tender, className }: CardProps) {
  return (
    <div
      data-testid="tender-row"
      className={cn(
        "group relative flex items-center gap-4 rounded-xl border bg-card px-4 py-3 transition-colors hover:border-primary/40 hover:bg-primary/[0.03] has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
        className,
      )}
    >
      <DomainGlyph domainKey={tender.domain_key} className="size-9" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] text-muted-foreground">{tender.reference_no}</span>
          <TenderStatusBadge status={tender.status} />
          <SourceBadge tender={tender} />
          {tender.emd_exempt_allowed && (
            <Badge variant="outline" className="gap-1 border-success/30 text-success">
              <ShieldCheck className="size-3" aria-hidden /> EMD exempt
            </Badge>
          )}
        </div>
        <p className="truncate font-medium group-hover:text-primary">
          <Link to={`/tenders/${tender.id}`} className={STRETCH}>
            {tender.title}
          </Link>
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {tender.buyer_org_name} · {[tender.district, tender.state_name].filter(Boolean).join(", ")} ·{" "}
          {tender.domain_name}
        </p>
      </div>
      <div className="hidden w-28 text-right md:block">
        <p className="font-semibold tabular">{formatINR(tender.estimated_value)}</p>
        <p className="text-[11px] text-muted-foreground">EMD {formatINR(tender.emd_amount)}</p>
      </div>
      <div className="hidden w-32 flex-col items-end gap-1 lg:flex">
        {tender.status === "published" ? <DeadlineChip deadline={tender.bid_submission_end} /> : null}
        <span className="text-[11px] text-muted-foreground">{formatDate(tender.bid_submission_end)}</span>
      </div>
      <div className="hidden w-12 items-center justify-end gap-1 text-xs text-muted-foreground xl:flex" title="Bids received">
        <Users className="size-3.5" aria-hidden />
        <span className="sr-only">Bids</span>
        {tender.bid_count ?? 0}
      </div>
      <div className="relative z-10">
        <WatchButton tenderId={tender.id} watched={tender.is_watched} />
      </div>
    </div>
  )
}

/** Skeleton grid matching TenderGridCard. */
export function TenderGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3" aria-busy>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-64 animate-pulse rounded-xl border bg-muted/40" />
      ))}
    </div>
  )
}
