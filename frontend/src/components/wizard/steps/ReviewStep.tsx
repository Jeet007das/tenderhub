import { AlertTriangle, ArrowRight, CheckCircle2, Rocket, XCircle } from "lucide-react"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"

import { STEPS, type Issue, type StepKey, type TenderFormValues } from "../schema"
import { TenderSummary } from "../TenderSummary"

export function ReviewStep({
  values,
  issues,
  warnings,
  documentsCount,
  onGoto,
  canPublish,
  onPublish,
  publishing,
  saved,
}: {
  values: TenderFormValues
  issues: Issue[]
  warnings: { field: string; message: string }[]
  documentsCount?: number
  onGoto: (step: StepKey) => void
  canPublish: boolean
  onPublish: () => Promise<void>
  publishing: boolean
  saved: boolean
}) {
  const counts: Partial<Record<StepKey, number>> = {}
  for (const i of issues) counts[i.step] = (counts[i.step] ?? 0) + 1
  const grouped = STEPS.map((s) => ({ step: s, items: issues.filter((i) => i.step === s.key) })).filter((g) => g.items.length)
  const ready = issues.length === 0

  return (
    <div className="space-y-6">
      {ready ? (
        <Alert className="border-success/30 bg-success/5">
          <CheckCircle2 className="text-success" />
          <AlertTitle>Ready to publish</AlertTitle>
          <AlertDescription>Every GFR check passed. Review the summary, then publish.</AlertDescription>
        </Alert>
      ) : (
        <Card className="ring-destructive/25">
          <CardContent className="space-y-4">
            <div className="flex items-center gap-2 font-semibold text-destructive">
              <XCircle className="size-5" /> {issues.length} {issues.length === 1 ? "thing needs" : "things need"} attention before publishing
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {grouped.map(({ step, items }) => (
                <div key={step.key} className="rounded-xl border bg-card p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-semibold">{step.label}</p>
                    <Button type="button" variant="ghost" size="xs" onClick={() => onGoto(step.key)}>
                      Fix <ArrowRight />
                    </Button>
                  </div>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    {items.map((i) => (
                      <li key={`${i.field}${i.message}`} className="flex gap-2">
                        <span className="mt-2 size-1 shrink-0 rounded-full bg-destructive" />
                        {i.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {warnings.length > 0 && (
        <Alert className="border-warning/30 bg-warning/10">
          <AlertTriangle className="text-warning-foreground dark:text-warning" />
          <AlertTitle>Warnings from the last publish check</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {warnings.map((w) => (
                <li key={`${w.field}${w.message}`}>{w.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <TenderSummary values={values} onEdit={onGoto} issueCounts={counts} documentsCount={documentsCount} />

      <div className="relative overflow-hidden rounded-2xl border bg-hero p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <h3 className="text-lg font-semibold">Publish this tender</h3>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Bidders across India can see it and matching saved searches are alerted. After publishing, changes go
              through a corrigendum.
            </p>
          </div>
          {canPublish ? (
            <ConfirmDialog
              title="Publish this tender?"
              description="The server runs the GFR checks again. If anything fails, you'll see what to fix."
              confirmLabel="Publish"
              onConfirm={onPublish}
              trigger={
                <Button
                  type="button"
                  size="lg"
                  disabled={!saved || publishing}
                  className="shadow-lg shadow-primary/20"
                  data-agent-action="tender.publish"
                >
                  {publishing ? <Spinner /> : <Rocket />} Publish tender
                </Button>
              }
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              You can prepare drafts. Someone with publish rights must publish it.
            </p>
          )}
        </div>
        {!saved && <p className="mt-3 text-xs text-muted-foreground">Save the draft before publishing.</p>}
      </div>
    </div>
  )
}
