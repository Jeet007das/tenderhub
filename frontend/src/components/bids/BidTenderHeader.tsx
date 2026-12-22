import { Building2, CalendarClock, ExternalLink, Landmark, MapPin, Wallet } from "lucide-react"
import { Link } from "react-router"

import { BidStatusBadge, ToneBadge } from "@/components/common/StatusBadge"
import { Button } from "@/components/ui/button"
import { deadlineLabel, formatDateTime, formatINR } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import type { BidStatus, TenderDetail } from "@/lib/types"

const TONE = { danger: "danger", warning: "warning", ok: "success", muted: "neutral" } as const

/** Hero card with the tender being bid on: who, where, how much and how long is left. */
export function BidTenderHeader({ tender, status, total }: { tender: TenderDetail; status: BidStatus; total?: number | null }) {
  const { stateName } = useLabels()
  const deadline = deadlineLabel(tender.bid_submission_end)
  return (
    <div className="relative overflow-hidden rounded-2xl border bg-hero p-5 md:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-muted-foreground">{tender.reference_no}</span>
            <BidStatusBadge status={status} />
            <ToneBadge tone={TONE[deadline.tone]}>
              <CalendarClock className="size-3" /> {deadline.text}
            </ToneBadge>
          </div>
          <h1 className="text-xl font-bold tracking-tight md:text-2xl">{tender.title}</h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Building2 className="size-4" /> {tender.buyer_org_name}
            </span>
            <span className="flex items-center gap-1.5">
              <MapPin className="size-4" /> {tender.district ? `${tender.district}, ` : ""}
              {tender.state_name || stateName(tender.state_code)}
            </span>
            <span className="flex items-center gap-1.5">
              <CalendarClock className="size-4" /> Closes {formatDateTime(tender.bid_submission_end)}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-stretch gap-3">
          <div className="rounded-xl border bg-card/80 px-4 py-2.5 backdrop-blur">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Wallet className="size-3.5" /> Estimate
            </p>
            <p className="text-lg font-bold tabular">{formatINR(tender.estimated_value)}</p>
          </div>
          <div className="rounded-xl border bg-card/80 px-4 py-2.5 backdrop-blur">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Landmark className="size-3.5" /> EMD
            </p>
            <p className="text-lg font-bold tabular">{tender.emd_amount ? formatINR(tender.emd_amount) : "Nil"}</p>
          </div>
          {total != null && (
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5">
              <p className="text-xs text-muted-foreground">Your bid</p>
              <p className="text-lg font-bold text-primary tabular">{formatINR(total)}</p>
            </div>
          )}
          <Button asChild variant="outline" className="h-auto">
            <Link to={`/tenders/${tender.id}`}>
              <ExternalLink /> Tender
            </Link>
          </Button>
        </div>
      </div>
    </div>
  )
}
