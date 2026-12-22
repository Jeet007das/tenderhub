import { Award, Trophy } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatINR } from "@/lib/format"
import { cn } from "@/lib/utils"

import type { RankedBid } from "./ranking"

const score = (n: number | null) => (n == null ? "—" : n.toFixed(n % 1 ? 1 : 0))

/** Financial ranking after opening: L1 (or QCBS H1), scores and the MSE L1 + 15% band. */
export function RankingTable({
  ranked,
  method,
  estimate,
  awardedBidId,
  canAward,
  onAward,
}: {
  ranked: RankedBid[]
  method: "l1" | "qcbs" | "lcs"
  estimate: number | null
  awardedBidId?: string | null
  canAward: boolean
  onAward: (bidId: string) => void
}) {
  const qcbs = method === "qcbs"
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table className="min-w-[820px]">
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead className="w-20">Rank</TableHead>
            <TableHead>Bidder</TableHead>
            <TableHead className="text-right">Total bid</TableHead>
            <TableHead className="text-right">vs estimate</TableHead>
            <TableHead className="text-right">Technical</TableHead>
            <TableHead className="text-right">Financial</TableHead>
            {qcbs && <TableHead className="text-right">Combined</TableHead>}
            <TableHead className="w-36" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {ranked.map((r) => {
            const diff = estimate && r.amount ? ((r.amount - estimate) / estimate) * 100 : null
            const awarded = awardedBidId === r.bid.id
            return (
              <TableRow key={r.bid.id} className={cn(r.isL1 && "bg-success/[0.04]", awarded && "bg-success/10")}>
                <TableCell>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold tabular",
                      r.isL1 ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {r.isL1 && <Trophy className="size-3" />}
                    {qcbs ? `H${r.rank}` : `L${r.rank}`}
                  </span>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{r.bid.vendor_org_name}</span>
                    {r.bid.vendor_msme && <Badge variant="outline">MSE</Badge>}
                    {r.mseBand && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Badge className="cursor-help bg-saffron/20 text-saffron-foreground hover:bg-saffron/30 dark:text-saffron">
                            L1 + 15%
                          </Badge>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-xs">
                          An MSE within 15% of L1 may match the L1 price and claim up to 25% of the order (MSE Order 2012).
                        </TooltipContent>
                      </Tooltip>
                    )}
                    {awarded && (
                      <Badge className="bg-success text-success-foreground">
                        <Award className="size-3" /> Awarded
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-right font-semibold tabular">{formatINR(r.amount, { compact: false })}</TableCell>
                <TableCell className={cn("text-right text-sm tabular", diff != null && (diff < 0 ? "text-success" : "text-destructive"))}>
                  {diff == null ? "—" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}%`}
                </TableCell>
                <TableCell className="text-right tabular">{score(r.techScore)}</TableCell>
                <TableCell className="text-right tabular">{score(r.finScore)}</TableCell>
                {qcbs && <TableCell className="text-right font-semibold tabular">{score(r.totalScore)}</TableCell>}
                <TableCell className="text-right">
                  {canAward && !awardedBidId && (
                    <Button size="sm" variant={r.isL1 ? "default" : "outline"} onClick={() => onAward(r.bid.id)}>
                      <Award /> Award
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
