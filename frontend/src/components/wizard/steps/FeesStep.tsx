import { BadgePercent, Banknote, Landmark, ShieldCheck, Sparkles } from "lucide-react"
import { useWatch, type UseFormReturn } from "react-hook-form"

import { NumberField, SelectField, SwitchField } from "@/components/forms/fields"
import { Separator } from "@/components/ui/separator"
import { formatINR } from "@/lib/format"

import { HintList } from "../HintList"
import { useEnumOptions } from "../options"
import { RadioCardsField } from "../RadioCardsField"
import { computeEmd, emdRatio, type Hint, type TenderFormValues } from "../schema"
import { Section } from "../Section"

export function FeesStep({ form, disabled }: { form: UseFormReturn<TenderFormValues>; disabled?: boolean }) {
  const { control } = form
  const opts = useEnumOptions()
  const [estimated, emdType, emdAmount, emdPct, psPct, bsd] = useWatch({
    control,
    name: ["estimated_value", "emd_type", "emd_amount", "emd_percentage", "performance_security_pct", "bid_securing_declaration"],
  })
  const emdInput = { estimated_value: estimated, emd_type: emdType, emd_amount: emdAmount, emd_percentage: emdPct }
  const emd = computeEmd(emdInput)
  const ratio = emdRatio(emdInput)

  const hints: Hint[] = (() => {
    const out: Hint[] = []
    if (ratio) {
      out.push(
        ratio.ok
          ? { level: "ok", text: `EMD is ${ratio.pct}% of the estimate, inside the GFR 170 band of 2–5%.` }
          : { level: "warn", text: `EMD is ${ratio.pct}% of the estimate. GFR 170 suggests 2–5%. Publishing still works, with a warning.` },
      )
    } else if (bsd) {
      out.push({ level: "ok", text: "Bid-securing declaration accepted instead of EMD (GFR 170(iii))." })
    } else {
      out.push({ level: "warn", text: "Enter the estimated value and EMD to check the 2–5% band." })
    }
    if (psPct != null) {
      out.push(
        psPct >= 3 && psPct <= 10
          ? { level: "ok", text: `Performance security ${psPct}% is inside GFR 171's 3–10%.` }
          : { level: "warn", text: `Performance security ${psPct}% is outside GFR 171's 3–10%.` },
      )
    }
    return out
  })()

  return (
    <div className="space-y-8">
      <Section title="Value & tender fee" icon={<Banknote />}>
        <div className="grid gap-4 md:grid-cols-2">
          <NumberField
            control={control}
            name="estimated_value"
            label="Estimated value"
            prefix="₹"
            required
            min={0}
            disabled={disabled}
            description={estimated ? `${formatINR(estimated)} · ${formatINR(estimated, { compact: false })}` : "Including all taxes."}
          />
          <NumberField
            control={control}
            name="tender_fee"
            label="Tender fee"
            prefix="₹"
            min={0}
            disabled={disabled}
            description="Non-refundable document fee. Enter 0 for none."
          />
        </div>
        <SwitchField
          control={control}
          name="tender_fee_exempt_allowed"
          label="Allow tender-fee exemption"
          description="MSEs registered on Udyam and DPIIT-recognised startups can claim exemption."
          disabled={disabled}
        />
      </Section>
      <Separator />
      <Section title="Earnest money deposit (EMD)" icon={<Landmark />}>
        <RadioCardsField
          control={control}
          name="emd_type"
          label="How is EMD set?"
          disabled={disabled}
          options={[
            { value: "fixed", label: "Fixed amount", description: "A rupee amount stated in the NIT." },
            { value: "percentage", label: "Percentage of value", description: "Computed from the estimated value." },
          ]}
        />
        <div className="grid gap-4 md:grid-cols-2">
          {emdType === "percentage" ? (
            <NumberField
              control={control}
              name="emd_percentage"
              label="EMD percentage"
              suffix="%"
              min={0}
              max={100}
              step="0.1"
              disabled={disabled}
              description={emd != null ? `Works out to ${formatINR(emd, { compact: false })}` : "Enter the estimated value to compute the amount."}
            />
          ) : (
            <NumberField
              control={control}
              name="emd_amount"
              label="EMD amount"
              prefix="₹"
              min={0}
              disabled={disabled}
              description={ratio ? `${ratio.pct}% of the estimated value` : undefined}
            />
          )}
          <div className="rounded-xl border bg-gradient-to-br from-primary/8 to-transparent p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">EMD payable</p>
            <p className="mt-1 text-2xl font-bold tabular">{emd != null ? formatINR(emd, { compact: false }) : "—"}</p>
            {ratio && (
              <p className={ratio.ok ? "text-xs text-success" : "text-xs text-warning-foreground dark:text-warning"}>
                {ratio.pct}% of estimate · {ratio.ok ? "within" : "outside"} 2–5%
              </p>
            )}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <SwitchField
            control={control}
            name="emd_exempt_allowed"
            label="Allow EMD exemption"
            description="For MSEs and recognised startups, as per the MSE procurement policy."
            disabled={disabled}
          />
          <SwitchField
            control={control}
            name="bid_securing_declaration"
            label="Accept bid-securing declaration"
            description="Bidders sign a declaration instead of paying EMD."
            disabled={disabled}
          />
        </div>
        <HintList hints={hints} />
      </Section>
      <Separator />
      <Section title="Contract terms" icon={<ShieldCheck />}>
        <div className="grid gap-4 md:grid-cols-3">
          <NumberField
            control={control}
            name="performance_security_pct"
            label="Performance security"
            suffix="%"
            min={0}
            max={100}
            step="0.5"
            disabled={disabled}
            description="GFR 171: 3–10% of contract value."
          />
          <NumberField control={control} name="bid_validity_days" label="Bid validity" suffix="days" min={1} step="1" required disabled={disabled} />
          <NumberField control={control} name="period_of_work_days" label="Period of work" suffix="days" min={1} step="1" disabled={disabled} />
        </div>
      </Section>
      <Separator />
      <Section title="Preferences" icon={<BadgePercent />} description="Public procurement policies applied during evaluation.">
        <div className="grid gap-3 md:grid-cols-2">
          <SwitchField
            control={control}
            name="mse_preference"
            label="MSE purchase preference"
            description="MSEs quoting within L1 + 15% may match L1 (MSE Order 2012)."
            disabled={disabled}
          />
          <SwitchField
            control={control}
            name="startup_relaxation"
            label="Startup relaxation"
            description="Relax prior turnover and experience for DPIIT startups."
            disabled={disabled}
          />
        </div>
        <SelectField
          control={control}
          name="mii_class_required"
          label="Make in India requirement"
          options={opts.miiClasses}
          disabled={disabled}
          description="Public Procurement (Preference to Make in India) Order 2017."
          className="md:max-w-md"
        />
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="size-3.5" /> The AI assistant can explain any of these rules. Open it from the bottom-right corner.
        </p>
      </Section>
    </div>
  )
}
