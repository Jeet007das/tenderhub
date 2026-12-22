import { Award, BadgeCheck, CircleX, Medal } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { BidEvaluation } from "@/lib/types"
import { cn } from "@/lib/utils"

function Score({ label, value, suffix = "" }: { label: string; value: number | null; suffix?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-bold tabular">{value == null ? "—" : `${value.toFixed(value % 1 ? 1 : 0)}${suffix}`}</p>
    </div>
  )
}

/** What the buyer decided about this bid, shown to the bidder after evaluation. */
export function EvaluationResultCard({ evaluation, awarded }: { evaluation: BidEvaluation; awarded?: boolean }) {
  const q = evaluation.qualified
  return (
    <Card className={cn("overflow-hidden", awarded && "ring-success/40")}>
      <div
        className={cn(
          "h-1",
          awarded ? "bg-success" : q === false ? "bg-destructive" : q ? "bg-primary" : "bg-muted",
        )}
      />
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {awarded ? (
            <>
              <Award className="size-5 text-success" /> Contract awarded to you
            </>
          ) : q === false ? (
            <>
              <CircleX className="size-5 text-destructive" /> Technically disqualified
            </>
          ) : q ? (
            <>
              <BadgeCheck className="size-5 text-primary" /> Technically qualified
            </>
          ) : (
            "Evaluation in progress"
          )}
          {evaluation.rank != null && (
            <Badge variant="secondary" className="gap-1">
              <Medal className="size-3" /> Rank L{evaluation.rank}
            </Badge>
          )}
          {evaluation.mse_preference_eligible && <Badge variant="outline">MSE preference: within L1 + 15%</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Score label="Technical score" value={evaluation.tech_score} />
          <Score label="Financial score" value={evaluation.fin_score} />
          <Score label="Combined score" value={evaluation.total_score} />
        </div>
        {evaluation.remarks && (
          <blockquote className="rounded-lg border-l-4 border-primary/40 bg-muted/40 px-4 py-2 text-sm">{evaluation.remarks}</blockquote>
        )}
      </CardContent>
    </Card>
  )
}
