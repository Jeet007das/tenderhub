import { useEffect } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Award, Info } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { NumberField, SelectField, TextareaField } from "@/components/forms/fields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, http } from "@/lib/api"
import { formatINR } from "@/lib/format"
import type { TenderDetail } from "@/lib/types"

import type { RankedBid } from "./ranking"

const schema = z.object({
  bid_id: z.string().min(1, "Choose the bidder"),
  amount: z.number({ error: "Enter the contract amount" }).positive("Must be above 0"),
  remarks: z.string().trim().max(2000),
})
type Values = z.infer<typeof schema>

export function AwardDialog({
  tender,
  ranked,
  initialBidId,
  open,
  onOpenChange,
  onAwarded,
}: {
  tender: TenderDetail
  ranked: RankedBid[]
  initialBidId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onAwarded: (t: TenderDetail) => void
}) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { bid_id: "", amount: 0, remarks: "" } })
  useEffect(() => {
    if (!open) return
    const pick = ranked.find((r) => r.bid.id === initialBidId) ?? ranked[0]
    form.reset({ bid_id: pick?.bid.id ?? "", amount: pick?.amount ?? 0, remarks: "" })
  }, [open, initialBidId, ranked, form])

  const bidId = useWatch({ control: form.control, name: "bid_id" })
  const chosen = ranked.find((r) => r.bid.id === bidId)
  const l1 = ranked.find((r) => r.isL1)

  const submit = form.handleSubmit(async (v) => {
    try {
      const t = await http.post<TenderDetail>(`/tenders/${tender.id}/award`, { bid_id: v.bid_id, amount: v.amount, remarks: v.remarks.trim() })
      onAwarded(t)
      toast.success("Contract awarded", { description: `${chosen?.bid.vendor_org_name} · ${formatINR(v.amount)}` })
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't award the contract")
    }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Award className="size-5 text-success" /> Award the contract
            </DialogTitle>
            <DialogDescription>
              {tender.reference_no} · {tender.title}
            </DialogDescription>
          </DialogHeader>
          <SelectField
            control={form.control}
            name="bid_id"
            label="Successful bidder"
            required
            options={ranked.map((r) => ({
              value: r.bid.id,
              label: `L${r.rank} · ${r.bid.vendor_org_name} · ${formatINR(r.amount)}`,
            }))}
          />
          {chosen && !chosen.isL1 && !chosen.mseBand && (
            <Alert>
              <Info />
              <AlertDescription>
                This isn't the L1 bid{l1 ? ` (${l1.bid.vendor_org_name}, ${formatINR(l1.amount)})` : ""}. Record the reason below:
                awards to other bidders are audited.
              </AlertDescription>
            </Alert>
          )}
          {chosen?.mseBand && (
            <Alert>
              <Info />
              <AlertDescription>
                MSE purchase preference: this bidder is within L1 + 15% and may be awarded if they match the L1 price
                {l1?.amount ? ` of ${formatINR(l1.amount, { compact: false })}` : ""}.
              </AlertDescription>
            </Alert>
          )}
          <NumberField control={form.control} name="amount" label="Contract amount" prefix="₹" min={0} required />
          <TextareaField control={form.control} name="remarks" label="Remarks" rows={3} description="Appears on the award notice." />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? <Spinner /> : <Award />} Award contract
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
