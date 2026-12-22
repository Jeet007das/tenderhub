import { useMemo } from "react"
import { CalendarClock, CalendarRange, Download, MessagesSquare, ShieldCheck, Sparkles } from "lucide-react"
import { useWatch, type UseFormReturn } from "react-hook-form"
import { toast } from "sonner"

import { DateTimeField, TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"

import { HintList } from "../HintList"
import { dateHints, type TenderFormValues } from "../schema"
import { Section } from "../Section"

const DATE_FIELDS = [
  ["doc_download_start", "Document download opens"],
  ["clarification_start", "Clarifications open"],
  ["bid_submission_start", "Bid submission opens"],
  ["prebid_meeting_at", "Pre-bid meeting"],
  ["clarification_end", "Clarifications close"],
  ["doc_download_end", "Document download closes"],
  ["bid_submission_end", "Bid submission closes"],
  ["bid_opening_at", "Technical bid opening"],
] as const

function at(days: number, hour: number, minute = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

export function DatesStep({ form, disabled }: { form: UseFormReturn<TenderFormValues>; disabled?: boolean }) {
  const { control } = form
  const values = useWatch({ control }) as TenderFormValues
  const hints = useMemo(() => dateHints(values), [values])

  const milestones = DATE_FIELDS.map(([key, label]) => ({ key, label, at: values[key] as string | null | undefined }))
    .filter((m): m is { key: (typeof DATE_FIELDS)[number][0]; label: (typeof DATE_FIELDS)[number][1]; at: string } => Boolean(m.at))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())

  const suggest = () => {
    const span = values.tender_type === "global" ? 28 : 21
    const plan: Partial<Record<(typeof DATE_FIELDS)[number][0], string>> = {
      doc_download_start: at(0, 10),
      bid_submission_start: at(0, 10),
      clarification_start: at(0, 10),
      prebid_meeting_at: at(7, 11),
      clarification_end: at(span - 7, 17),
      doc_download_end: at(span + 1, 15),
      bid_submission_end: at(span + 1, 15),
      bid_opening_at: at(span + 2, 15, 30),
    }
    let filled = 0
    for (const [k, v] of Object.entries(plan) as [(typeof DATE_FIELDS)[number][0], string][]) {
      if (!form.getValues(k)) {
        form.setValue(k, v, { shouldDirty: true, shouldValidate: true })
        filled += 1
      }
    }
    toast.success(filled ? `Filled ${filled} dates with a ${span}-day GFR schedule` : "All dates are already set")
  }

  return (
    <div className="grid gap-8 xl:grid-cols-[1fr_320px]">
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed bg-muted/30 p-3">
          <p className="text-sm text-muted-foreground">
            Times are in your local time zone. Bidders see them in theirs.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={suggest} disabled={disabled}>
            <Sparkles /> Suggest a compliant schedule
          </Button>
        </div>
        <Section title="Bid submission" icon={<CalendarRange />} description="The window in which vendors upload bids.">
          <div className="grid gap-4 md:grid-cols-2">
            <DateTimeField control={control} name="bid_submission_start" label="Submission opens" disabled={disabled} />
            <DateTimeField control={control} name="bid_submission_end" label="Submission closes" required disabled={disabled} />
          </div>
        </Section>
        <Separator />
        <Section title="Bid opening" icon={<ShieldCheck />}>
          <div className="grid gap-4 md:grid-cols-2">
            <DateTimeField control={control} name="bid_opening_at" label="Technical bid opening" required disabled={disabled} />
            <TextField control={control} name="bid_opening_place" label="Opening venue" disabled={disabled} placeholder="Online on the portal" />
          </div>
        </Section>
        <Separator />
        <Section title="Pre-bid meeting & clarifications" icon={<MessagesSquare />}>
          <div className="grid gap-4 md:grid-cols-2">
            <DateTimeField control={control} name="prebid_meeting_at" label="Pre-bid meeting" disabled={disabled} />
            <TextField control={control} name="prebid_meeting_place" label="Meeting venue or link" disabled={disabled} />
            <DateTimeField control={control} name="clarification_start" label="Clarifications open" disabled={disabled} />
            <DateTimeField control={control} name="clarification_end" label="Clarifications close" disabled={disabled} />
          </div>
        </Section>
        <Separator />
        <Section title="Document download" icon={<Download />}>
          <div className="grid gap-4 md:grid-cols-2">
            <DateTimeField control={control} name="doc_download_start" label="Download opens" disabled={disabled} />
            <DateTimeField control={control} name="doc_download_end" label="Download closes" disabled={disabled} />
          </div>
        </Section>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="size-4 text-primary" /> GFR 2017 checks
            </CardTitle>
          </CardHeader>
          <CardContent>
            <HintList hints={hints} />
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <CalendarClock className="size-4 text-primary" /> Timeline
            </CardTitle>
          </CardHeader>
          <CardContent>
            {milestones.length === 0 ? (
              <p className="text-sm text-muted-foreground">Dates you set appear here in order.</p>
            ) : (
              <ol className="relative space-y-3 border-l pl-4">
                {milestones.map((m) => (
                  <li key={m.key} className="relative">
                    <span
                      className={cn(
                        "absolute top-1.5 -left-[1.3rem] size-2.5 rounded-full border-2 border-background",
                        m.key === "bid_submission_end" ? "bg-saffron" : m.key === "bid_opening_at" ? "bg-success" : "bg-primary",
                      )}
                    />
                    <p className="text-sm font-medium">{m.label}</p>
                    <p className="text-xs text-muted-foreground tabular">{formatDateTime(m.at)}</p>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </aside>
    </div>
  )
}
