import { useMemo } from "react"
import { IndianRupee, TrendingDown, TrendingUp } from "lucide-react"
import { Controller, useWatch, type UseFormReturn } from "react-hook-form"

import { NumberField } from "@/components/forms/fields"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Section } from "@/components/wizard/Section"
import { formatINR } from "@/lib/format"
import type { TenderDetail } from "@/lib/types"
import { cn } from "@/lib/utils"

import { bidTotals, estimateOf, type BidFormValues } from "./bidSchema"

const inr2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 })

export function QuoteComparison({ total, estimate }: { total: number; estimate: number | null }) {
  if (!estimate || !total) return null
  const diff = ((total - estimate) / estimate) * 100
  const below = diff < 0
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border p-4",
        below ? "border-success/25 bg-success/5" : diff > 10 ? "border-destructive/25 bg-destructive/5" : "border-warning/30 bg-warning/10",
      )}
    >
      {below ? <TrendingDown className="size-5 text-success" /> : <TrendingUp className="size-5 text-destructive" />}
      <div className="text-sm">
        <p className="font-medium">
          Your quote is <span className="tabular">{Math.abs(diff).toFixed(1)}%</span> {below ? "below" : "above"} the estimate
        </p>
        <p className="text-muted-foreground">
          {inr2.format(total)} against an estimate of {inr2.format(estimate)}
          {diff > 10 && ". Quotes well above the estimate are often rejected."}
        </p>
      </div>
    </div>
  )
}

export function FinancialSection({ form, tender }: { form: UseFormReturn<BidFormValues>; tender: TenderDetail }) {
  const { control } = form
  const financial = useWatch({ control, name: "financial" })
  const totals = useMemo(() => bidTotals(tender.boq, financial), [tender.boq, financial])
  const estimate = estimateOf(tender)

  if (!tender.boq.length) {
    return (
      <Section title="Your price" icon={<IndianRupee />} description="This tender has no BOQ. Quote one lump-sum amount.">
        <div className="grid gap-4 md:grid-cols-2">
          <NumberField control={control} name="financial.lump_sum" label="Quoted amount (before GST)" prefix="₹" min={0} required />
          <NumberField control={control} name="financial.lump_gst_pct" label="GST rate" suffix="%" min={0} max={28} />
        </div>
        <Totals subtotal={totals.quoted} gst={totals.gst} total={totals.total} />
        <QuoteComparison total={totals.total} estimate={estimate} />
      </Section>
    )
  }

  return (
    <Section
      title="Price the bill of quantities"
      icon={<IndianRupee />}
      description={`${totals.priced} of ${tender.boq.length} lines priced. Amounts and GST update as you type.`}
    >
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table className="min-w-[760px]">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-10 text-center">#</TableHead>
              <TableHead>Item</TableHead>
              <TableHead className="w-20">Unit</TableHead>
              <TableHead className="w-24 text-right">Qty</TableHead>
              <TableHead className="w-36 text-right">Your rate (₹)</TableHead>
              <TableHead className="w-16 text-right">GST</TableHead>
              <TableHead className="w-36 text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tender.boq.map((line, i) => (
              <TableRow key={line.line_no}>
                <TableCell className="text-center text-xs text-muted-foreground tabular">{line.line_no}</TableCell>
                <TableCell>
                  <p className="text-sm font-medium">{line.description}</p>
                  {line.item_code && <p className="font-mono text-xs text-muted-foreground">{line.item_code}</p>}
                </TableCell>
                <TableCell className="text-sm">{line.unit}</TableCell>
                <TableCell className="text-right tabular">{line.quantity}</TableCell>
                <TableCell>
                  <Controller
                    control={control}
                    name={`financial.rates.${i}.rate`}
                    render={({ field, fieldState }) => (
                      <Input
                        ref={field.ref}
                        name={`financial.rates.${i}.rate`}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min={0}
                        value={field.value ?? ""}
                        onBlur={field.onBlur}
                        onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
                        aria-label={`Rate for line ${line.line_no}: ${line.description}`}
                        aria-invalid={fieldState.invalid}
                        className="h-8 text-right tabular"
                      />
                    )}
                  />
                </TableCell>
                <TableCell className="text-right text-sm text-muted-foreground tabular">{line.gst_pct}%</TableCell>
                <TableCell className="text-right font-medium tabular" data-testid={`bid-amount-${i}`}>
                  {inr2.format(totals.items[i]?.amount ?? 0)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter className="bg-muted/30">
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={6} className="text-right text-muted-foreground">
                Quoted amount (before GST)
              </TableCell>
              <TableCell className="text-right font-medium tabular" data-testid="bid-quoted">
                {inr2.format(totals.quoted)}
              </TableCell>
            </TableRow>
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={6} className="text-right text-muted-foreground">
                GST
              </TableCell>
              <TableCell className="text-right font-medium tabular" data-testid="bid-gst">
                {inr2.format(totals.gst)}
              </TableCell>
            </TableRow>
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={6} className="text-right font-semibold">
                Total bid value
              </TableCell>
              <TableCell className="text-right text-base font-bold text-primary tabular" data-testid="bid-total">
                {inr2.format(totals.total)}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <QuoteComparison total={totals.total} estimate={estimate} />
    </Section>
  )
}

function Totals({ subtotal, gst, total }: { subtotal: number; gst: number; total: number }) {
  return (
    <dl className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3">
      <div>
        <dt className="text-xs text-muted-foreground">Before GST</dt>
        <dd className="text-lg font-semibold tabular">{formatINR(subtotal, { compact: false })}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">GST</dt>
        <dd className="text-lg font-semibold tabular">{formatINR(gst, { compact: false })}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Total</dt>
        <dd className="text-lg font-bold text-primary tabular">{formatINR(total, { compact: false })}</dd>
      </div>
    </dl>
  )
}
