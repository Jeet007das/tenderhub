import { Table2 } from "lucide-react"

import { EmptyState } from "@/components/common/States"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatINR, formatNumber } from "@/lib/format"
import type { BoqItem } from "@/lib/types"

import { boqTotals } from "./utils"

export function BoqTab({ items }: { items: BoqItem[] }) {
  if (!items.length) {
    return <EmptyState icon={<Table2 />} title="No bill of quantities" description="This tender doesn't publish line items. Quote as described in the tender documents." />
  }
  const totals = boqTotals(items)
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["Line items", formatNumber(items.length)],
          ["Estimated subtotal", formatINR(totals.subtotal)],
          ["Estimated total incl. GST", formatINR(totals.total)],
        ].map(([label, value]) => (
          <Card key={label} size="sm" className="bg-gradient-to-br from-primary/5 to-transparent">
            <CardContent>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="font-heading text-xl font-bold tabular">{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead className="w-12">#</TableHead>
              <TableHead>Item</TableHead>
              <TableHead>Unit</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Est. rate</TableHead>
              <TableHead className="text-right">GST</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.line_no}>
                <TableCell className="text-muted-foreground tabular">{i.line_no}</TableCell>
                <TableCell className="max-w-md whitespace-normal">
                  <p className="font-medium">{i.description}</p>
                  {i.item_code && <p className="font-mono text-[11px] text-muted-foreground">{i.item_code}</p>}
                </TableCell>
                <TableCell>{i.unit}</TableCell>
                <TableCell className="text-right tabular">{formatNumber(i.quantity)}</TableCell>
                <TableCell className="text-right tabular">{formatINR(i.estimated_rate)}</TableCell>
                <TableCell className="text-right tabular">{i.gst_pct}%</TableCell>
                <TableCell className="text-right font-medium tabular">{formatINR(i.amount ?? i.quantity * i.estimated_rate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={6} className="text-right">Subtotal</TableCell>
              <TableCell className="text-right tabular">{formatINR(totals.subtotal)}</TableCell>
            </TableRow>
            <TableRow>
              <TableCell colSpan={6} className="text-right">GST</TableCell>
              <TableCell className="text-right tabular">{formatINR(totals.gst)}</TableCell>
            </TableRow>
            <TableRow className="text-base">
              <TableCell colSpan={6} className="text-right font-semibold">Estimated total</TableCell>
              <TableCell className="text-right font-bold text-primary tabular">{formatINR(totals.total)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Card>
    </div>
  )
}
