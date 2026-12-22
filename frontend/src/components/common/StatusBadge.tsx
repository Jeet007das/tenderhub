import { Badge } from "@/components/ui/badge"
import { BID_STATUS, TENDER_STATUS, TONE_CLASSES } from "@/lib/format"
import type { BidStatus, TenderStatus } from "@/lib/types"
import { cn } from "@/lib/utils"

export function TenderStatusBadge({ status, className }: { status: TenderStatus; className?: string }) {
  const meta = TENDER_STATUS[status] ?? { label: status, tone: "neutral" as const }
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", TONE_CLASSES[meta.tone], className)}>
      <span className="size-1.5 rounded-full bg-current" />
      {meta.label}
    </Badge>
  )
}

export function BidStatusBadge({ status, className }: { status: BidStatus; className?: string }) {
  const meta = BID_STATUS[status] ?? { label: status, tone: "neutral" as const }
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", TONE_CLASSES[meta.tone], className)}>
      <span className="size-1.5 rounded-full bg-current" />
      {meta.label}
    </Badge>
  )
}

export function ToneBadge({
  tone,
  children,
  className,
}: {
  tone: keyof typeof TONE_CLASSES
  children: React.ReactNode
  className?: string
}) {
  return (
    <Badge variant="outline" className={cn("font-medium", TONE_CLASSES[tone], className)}>
      {children}
    </Badge>
  )
}
