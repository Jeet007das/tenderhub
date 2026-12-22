import { BadgeCheck, Banknote, FileSignature, Landmark, ReceiptIndianRupee, ScrollText, ShieldCheck } from "lucide-react"
import { useWatch, type UseFormReturn } from "react-hook-form"

import { CheckboxField, NumberField, SelectField, TextareaField, TextField } from "@/components/forms/fields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Separator } from "@/components/ui/separator"
import { RadioCardsField, type RadioCardOption } from "@/components/wizard/RadioCardsField"
import { Section } from "@/components/wizard/Section"
import { formatINR } from "@/lib/format"
import type { TenderDetail } from "@/lib/types"

import type { BidFormValues, EmdMode } from "./bidSchema"

export function EmdSection({ form, tender }: { form: UseFormReturn<BidFormValues>; tender: TenderDetail }) {
  const { control } = form
  const mode = useWatch({ control, name: "emd.mode" })
  const options: RadioCardOption<EmdMode>[] = [
    { value: "bg", label: "Bank guarantee", icon: <Landmark className="size-4" />, description: "BG from a scheduled commercial bank." },
    { value: "dd", label: "Demand draft", icon: <ReceiptIndianRupee className="size-4" />, description: "DD in favour of the inviting authority." },
    { value: "online", label: "Online payment", icon: <Banknote className="size-4" />, description: "NEFT/RTGS or the payment gateway." },
  ]
  if (tender.emd_exempt_allowed)
    options.push({ value: "exempt", label: "Exemption", icon: <BadgeCheck className="size-4" />, description: "MSE (Udyam) or DPIIT startup." })
  if (tender.bid_securing_declaration)
    options.push({ value: "declaration", label: "Bid-securing declaration", icon: <FileSignature className="size-4" />, description: "Sign a declaration instead of paying." })

  const noEmd = !tender.emd_amount && !tender.bid_securing_declaration
  return (
    <Section
      title="Earnest money deposit"
      icon={<ShieldCheck />}
      description={tender.emd_amount ? `The tender asks for ${formatINR(tender.emd_amount, { compact: false })}.` : undefined}
    >
      {noEmd ? (
        <Alert>
          <ShieldCheck />
          <AlertDescription>This tender doesn't ask for EMD. Nothing to do here.</AlertDescription>
        </Alert>
      ) : (
        <>
          <RadioCardsField control={control} name="emd.mode" label="How will you furnish EMD?" options={options} columns={options.length > 3 ? 5 : 3} />
          {(mode === "bg" || mode === "dd") && (
            <div className="grid gap-4 md:grid-cols-3">
              <TextField control={control} name="emd.reference" label={mode === "bg" ? "BG number" : "DD number"} required />
              <TextField control={control} name="emd.bank" label="Issuing bank" required />
              <NumberField control={control} name="emd.amount" label="Amount" prefix="₹" min={0} required />
            </div>
          )}
          {mode === "online" && (
            <div className="grid gap-4 md:grid-cols-2">
              <TextField control={control} name="emd.reference" label="UTR / transaction reference" required />
              <NumberField control={control} name="emd.amount" label="Amount" prefix="₹" min={0} required />
            </div>
          )}
          {mode === "exempt" && (
            <TextareaField
              control={control}
              name="emd.exemption_reason"
              label="Grounds for exemption"
              rows={3}
              required
              description="E.g. registered MSE with Udyam number, or DPIIT-recognised startup. Upload the certificate under Documents."
            />
          )}
          {mode === "declaration" && (
            <Alert>
              <FileSignature />
              <AlertDescription>
                By submitting you agree that if you withdraw or modify your bid during its validity, or refuse the award, you
                can be suspended from bidding for the period the buyer specifies.
              </AlertDescription>
            </Alert>
          )}
        </>
      )}
    </Section>
  )
}

const MII = [
  { value: "none", label: "Not claiming local-content preference" },
  { value: "class_1", label: "Class-I local supplier (≥ 50%)" },
  { value: "class_2", label: "Class-II local supplier (> 20%)" },
]

export function DeclarationsSection({ form, tender }: { form: UseFormReturn<BidFormValues>; tender: TenderDetail }) {
  const { control } = form
  return (
    <div className="space-y-8">
      <Section
        title="Make in India"
        icon={<ScrollText />}
        description={
          tender.mii_class_required === "none"
            ? "Optional. Declaring local content can earn purchase preference."
            : `This tender needs a ${tender.mii_class_required === "class_1" ? "Class-I" : "Class-II"} local supplier.`
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <SelectField control={control} name="declarations.mii_class" label="Local supplier class" options={MII} />
          <NumberField control={control} name="declarations.local_content_pct" label="Local content" suffix="%" min={0} max={100} />
        </div>
      </Section>
      <Separator />
      <Section title="MSE registration" icon={<BadgeCheck />} description="Needed for MSE purchase preference and fee/EMD exemption.">
        <TextField control={control} name="declarations.udyam_number" label="Udyam registration number" placeholder="UDYAM-MH-33-0001234" className="md:max-w-md" />
      </Section>
      <Separator />
      <Section title="Declarations" icon={<FileSignature />} description="Both are required to submit.">
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <CheckboxField
            control={control}
            name="declarations.no_blacklisting"
            label="We are not blacklisted or debarred"
            description="Our firm is not banned or suspended by any ministry, department or PSU at the time of bidding."
          />
          <Separator />
          <CheckboxField
            control={control}
            name="declarations.accept_terms"
            label="We accept the tender's terms and conditions"
            description="Including the bid validity, performance security and the conditions of contract."
          />
        </div>
      </Section>
    </div>
  )
}
