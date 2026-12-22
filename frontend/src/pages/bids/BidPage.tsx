// A vendor's bid on one tender: technical compliance, BOQ pricing, EMD, declarations and
// documents, autosaved while it's a draft. Read-only after submission, with the buyer's
// evaluation once it exists.
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ArrowRight, CheckCircle2, FolderOpen, Lock, Send, Undo2, XCircle } from "lucide-react"
import { useForm, useWatch, type Control } from "react-hook-form"
import { useParams, useSearchParams } from "react-router"
import { toast } from "sonner"

import { BidTenderHeader } from "@/components/bids/BidTenderHeader"
import {
  bidSchema,
  bidTotals,
  estimateOf,
  fromBid,
  submitIssues,
  toBidPayload,
  type BidFormValues,
  type BidIssue,
  type BidSectionKey,
} from "@/components/bids/bidSchema"
import { DeclarationsSection, EmdSection } from "@/components/bids/EmdDeclarationsSections"
import { EvaluationResultCard } from "@/components/bids/EvaluationResultCard"
import { FinancialSection, QuoteComparison } from "@/components/bids/FinancialSection"
import { TechnicalSection } from "@/components/bids/TechnicalSection"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { ErrorState } from "@/components/common/States"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { LinkedDocuments } from "@/components/wizard/DocumentList"
import { SaveIndicator } from "@/components/wizard/SaveIndicator"
import { Section } from "@/components/wizard/Section"
import { Stepper, type StepState } from "@/components/wizard/Stepper"
import { useAutosave } from "@/components/wizard/useAutosave"
import { ApiError, http } from "@/lib/api"
import { formatDateTime, formatINR } from "@/lib/format"
import type { BidDetail, TenderDetail } from "@/lib/types"

const SECTIONS: { key: BidSectionKey; label: string; description: string }[] = [
  { key: "technical", label: "Technical", description: "Compliance and capability" },
  { key: "financial", label: "Financial", description: "Rates against the BOQ" },
  { key: "emd", label: "EMD", description: "Earnest money" },
  { key: "declarations", label: "Declarations", description: "MII, MSE, undertakings" },
  { key: "documents", label: "Documents", description: "Certificates and proofs" },
  { key: "review", label: "Review & submit", description: "Check and send" },
]

export default function BidPage() {
  const { id } = useParams()
  const bid = useQuery({ queryKey: ["bid", id], queryFn: () => http.get<BidDetail>(`/bids/${id}`), enabled: Boolean(id) })
  const tenderId = bid.data?.tender.id
  const tender = useQuery({
    queryKey: ["tender", tenderId],
    queryFn: () => http.get<TenderDetail>(`/tenders/${tenderId}`),
    enabled: Boolean(tenderId),
  })

  if (bid.isLoading || (tenderId && tender.isLoading)) return <BidSkeleton />
  if (bid.error) return <ErrorState error={bid.error} onRetry={() => void bid.refetch()} />
  if (tender.error) return <ErrorState error={tender.error} onRetry={() => void tender.refetch()} />
  if (!bid.data || !tender.data) return null
  return <BidWorkspace key={bid.data.id} bid={bid.data} tender={tender.data} />
}

function BidWorkspace({ bid, tender }: { bid: BidDetail; tender: TenderDetail }) {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const section: BidSectionKey = SECTIONS.find((s) => s.key === params.get("section"))?.key ?? "technical"
  const index = SECTIONS.findIndex((s) => s.key === section)
  // A bid that was saved before (version > 1) or submitted reopens with every section counted, so the
  // completion bar reflects the saved work rather than this visit's clicks.
  const [visited, setVisited] = useState<Set<BidSectionKey>>(
    () => new Set(bid.submitted_at || bid.version > 1 ? SECTIONS.map((s) => s.key) : ["technical"]),
  )
  const [serverIssues, setServerIssues] = useState<string[]>([])
  const [busy, setBusy] = useState<"submit" | "withdraw" | null>(null)

  const [openedAt] = useState(() => Date.now())
  const deadlinePassed = tender.bid_submission_end ? new Date(tender.bid_submission_end).getTime() < openedAt : false
  const editable = bid.status === "draft" && !deadlinePassed && tender.status === "published"

  const form = useForm<BidFormValues>({
    resolver: zodResolver(bidSchema),
    defaultValues: fromBid(bid, tender),
    mode: "onTouched",
  })

  const save = useCallback(
    async (payload: ReturnType<typeof toBidPayload>) => {
      const next = await http.patch<BidDetail>(`/bids/${bid.id}`, payload)
      qc.setQueryData(["bid", bid.id], next)
    },
    [bid.id, qc],
  )
  const autosave = useAutosave({ form, enabled: editable, toPayload: (v) => toBidPayload(v, tender), save })
  const { markSaved, flush } = autosave
  useEffect(() => markSaved(), [markSaved])

  const goto = (key: BidSectionKey) => {
    setVisited((prev) => new Set(prev).add(key))
    setParams((p) => {
      const n = new URLSearchParams(p)
      n.set("section", key)
      return n
    })
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const submit = async () => {
    setBusy("submit")
    try {
      if (!(await flush())) {
        toast.error("Save your latest changes first")
        return
      }
      const next = await http.post<BidDetail>(`/bids/${bid.id}/submit`)
      qc.setQueryData(["bid", bid.id], next)
      void qc.invalidateQueries({ queryKey: ["bids", "mine"] })
      setServerIssues([])
      toast.success("Bid submitted", { description: "You can withdraw it until the deadline." })
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) {
        const messages = Object.values(e.fieldErrors())
        setServerIssues(messages.length ? messages : [e.message])
        toast.error("The bid isn't ready to submit", { description: e.message })
      } else toast.error(e instanceof ApiError ? e.message : "Couldn't submit the bid")
    } finally {
      setBusy(null)
    }
  }

  const withdraw = async () => {
    setBusy("withdraw")
    try {
      const next = await http.post<BidDetail>(`/bids/${bid.id}/withdraw`)
      if (next) qc.setQueryData(["bid", bid.id], next)
      else void qc.invalidateQueries({ queryKey: ["bid", bid.id] })
      void qc.invalidateQueries({ queryKey: ["bids", "mine"] })
      toast.success("Bid withdrawn")
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't withdraw the bid")
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-6 pb-4">
      <LiveHeader control={form.control} tender={tender} bid={bid} />

      {bid.evaluation && <EvaluationResultCard evaluation={bid.evaluation} awarded={bid.status === "awarded"} />}

      {!editable && (
        <Alert>
          <Lock />
          <AlertTitle>
            {bid.status === "draft"
              ? deadlinePassed
                ? "The deadline has passed"
                : "This tender isn't open for bids"
              : `Submitted ${bid.submitted_at ? formatDateTime(bid.submitted_at) : ""}`}
          </AlertTitle>
          <AlertDescription>
            {bid.status === "draft" ? "This draft can no longer be changed or submitted." : "Your bid is read-only. You can see exactly what the buyer received."}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
        <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
          <BidStepper control={form.control} tender={tender} current={section} visited={visited} onSelect={goto} />
          {editable && (
            <SaveIndicator status={autosave.status} savedAt={autosave.savedAt} onRetry={() => void flush()} idleText="Draft · autosaves" />
          )}
        </aside>

        <form noValidate onSubmit={(e) => e.preventDefault()} className="min-w-0 space-y-4" aria-label="Bid form">
          <Card>
            <CardContent>
              <div className="min-w-0 space-y-6">
                <div className="flex items-center gap-3">
                  <Badge variant="outline" className="tabular">
                    {index + 1} / {SECTIONS.length}
                  </Badge>
                  <h2 className="text-lg font-semibold tracking-tight">{SECTIONS[index].label}</h2>
                </div>
                {/* A disabled fieldset makes every input read-only after submission in one place. */}
                <fieldset disabled={!editable} className="min-w-0 space-y-6">
                  {section === "technical" && <TechnicalSection form={form} tender={tender} />}
                  {section === "financial" && <FinancialSection form={form} tender={tender} />}
                  {section === "emd" && <EmdSection form={form} tender={tender} />}
                  {section === "declarations" && <DeclarationsSection form={form} tender={tender} />}
                </fieldset>
                {section === "documents" && (
                  <Section
                    title="Bid documents"
                    icon={<FolderOpen />}
                    description="Registration certificates, turnover statements, work orders and completion certificates. Only your organisation sees them until the deadline."
                  >
                    <LinkedDocuments kind="bid_document" entityType="bid" entityId={bid.id} readOnly={!editable} />
                  </Section>
                )}
                {section === "review" && (
                  <BidReview
                    control={form.control}
                    tender={tender}
                    bid={bid}
                    editable={editable}
                    serverIssues={serverIssues}
                    onGoto={goto}
                  />
                )}
              </div>
            </CardContent>
          </Card>

          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-background/85 p-2.5 shadow-lg shadow-foreground/5 backdrop-blur-md">
            <Button type="button" variant="ghost" onClick={() => goto(SECTIONS[Math.max(index - 1, 0)].key)} disabled={index === 0}>
              <ArrowLeft /> Back
            </Button>
            <div className="flex items-center gap-2">
              {bid.status === "submitted" && !deadlinePassed && (
                <ConfirmDialog
                  title="Withdraw this bid?"
                  description="The buyer won't see it. Depending on the tender, you may not be able to bid again."
                  confirmLabel="Withdraw bid"
                  destructive
                  onConfirm={withdraw}
                  trigger={
                    <Button type="button" variant="destructive" disabled={busy !== null}>
                      {busy === "withdraw" ? <Spinner /> : <Undo2 />} Withdraw
                    </Button>
                  }
                />
              )}
              {editable && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => ((await flush()) ? toast.success("Draft saved") : toast.error("Couldn't save the draft"))}
                  disabled={autosave.status === "saving"}
                >
                  Save draft
                </Button>
              )}
              {index < SECTIONS.length - 1 ? (
                <Button type="button" onClick={() => goto(SECTIONS[index + 1].key)}>
                  Next: {SECTIONS[index + 1].label} <ArrowRight />
                </Button>
              ) : (
                editable && (
                  <ConfirmDialog
                    title="Submit your bid?"
                    description={`Your bid is sealed until opening on ${formatDateTime(tender.bid_opening_at)}. You can withdraw it until the deadline, but not edit it.`}
                    confirmLabel="Submit bid"
                    onConfirm={submit}
                    trigger={
                      <Button type="button" disabled={busy !== null} className="shadow-lg shadow-primary/20">
                        {busy === "submit" ? <Spinner /> : <Send />} Submit bid
                      </Button>
                    }
                  />
                )
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

function LiveHeader({ control, tender, bid }: { control: Control<BidFormValues>; tender: TenderDetail; bid: BidDetail }) {
  const financial = useWatch({ control, name: "financial" })
  const totals = bidTotals(tender.boq, financial)
  const total = bid.status === "draft" ? (totals.priced ? totals.total : null) : (bid.financial?.total_amount ?? null)
  return <BidTenderHeader tender={tender} status={bid.status} total={total} />
}

function BidStepper({
  control,
  tender,
  current,
  visited,
  onSelect,
}: {
  control: Control<BidFormValues>
  tender: TenderDetail
  current: BidSectionKey
  visited: Set<BidSectionKey>
  onSelect: (key: BidSectionKey) => void
}) {
  const values = useDeferredValue(useWatch({ control }) as BidFormValues)
  const issues = useMemo(() => submitIssues(values, tender), [values, tender])
  const states: Partial<Record<BidSectionKey, StepState>> = {}
  const counts: Partial<Record<BidSectionKey, number>> = {}
  for (const s of SECTIONS) {
    const n = issues.filter((i) => i.section === s.key).length
    counts[s.key] = visited.has(s.key) ? n : 0
    if (s.key === "review" || s.key === "documents" || !visited.has(s.key) || s.key === current) states[s.key] = "todo"
    else states[s.key] = n ? "warning" : "complete"
  }
  return <Stepper steps={SECTIONS} current={current} states={states} issueCounts={counts} onSelect={onSelect} />
}

function BidReview({
  control,
  tender,
  bid,
  editable,
  serverIssues,
  onGoto,
}: {
  control: Control<BidFormValues>
  tender: TenderDetail
  bid: BidDetail
  editable: boolean
  serverIssues: string[]
  onGoto: (key: BidSectionKey) => void
}) {
  const values = useWatch({ control }) as BidFormValues
  const issues: BidIssue[] = useMemo(() => (editable ? submitIssues(values, tender) : []), [values, tender, editable])
  const totals = bidTotals(tender.boq, values.financial)
  const met = values.technical.compliance.filter((c) => c.complies).length
  const emdLabel = { bg: "Bank guarantee", dd: "Demand draft", online: "Online payment", exempt: "Exemption claimed", declaration: "Bid-securing declaration" }
  return (
    <div className="space-y-6">
      {editable &&
        (issues.length === 0 && serverIssues.length === 0 ? (
          <Alert className="border-success/30 bg-success/5">
            <CheckCircle2 className="text-success" />
            <AlertTitle>Ready to submit</AlertTitle>
            <AlertDescription>Every check passed. Submit before {formatDateTime(tender.bid_submission_end)}.</AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-2 rounded-xl border border-destructive/25 bg-destructive/5 p-4">
            <p className="flex items-center gap-2 font-semibold text-destructive">
              <XCircle className="size-5" /> {issues.length + serverIssues.length} to fix before submitting
            </p>
            <ul className="space-y-1.5 text-sm">
              {issues.map((i) => (
                <li key={i.field + i.message} className="flex items-center justify-between gap-3">
                  <span>{i.message}</span>
                  <Button type="button" variant="ghost" size="xs" onClick={() => onGoto(i.section)}>
                    Fix <ArrowRight />
                  </Button>
                </li>
              ))}
              {serverIssues.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        ))}

      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Criteria met", `${met} of ${values.technical.compliance.length}`],
          ["Similar works", String(values.technical.similar_works.length)],
          ["Total bid value", formatINR(bid.status === "draft" ? totals.total : (bid.financial?.total_amount ?? totals.total), { compact: false })],
          ["EMD", values.emd.mode ? emdLabel[values.emd.mode] : "Not chosen"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular">{value}</dd>
          </div>
        ))}
      </dl>
      <QuoteComparison total={bid.status === "draft" ? totals.total : (bid.financial?.total_amount ?? 0)} estimate={estimateOf(tender)} />
    </div>
  )
}

function BidSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading bid">
      <Skeleton className="h-36 w-full rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-[250px_1fr]">
        <div className="space-y-2">
          {SECTIONS.map((s) => (
            <Skeleton key={s.key} className="h-11 w-full" />
          ))}
        </div>
        <Skeleton className="h-[480px] w-full rounded-xl" />
      </div>
    </div>
  )
}
