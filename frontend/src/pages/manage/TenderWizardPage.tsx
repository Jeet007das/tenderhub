// The tender wizard: nine steps over one react-hook-form instance.
// /manage/tenders/new creates the draft on the first save, then moves to /manage/tenders/:id/edit,
// where every change is autosaved (debounced PATCH). Published tenders are read-only here:
// changes go through a corrigendum.
// The UI agent can fill this form and press its buttons (Next, Save draft, Publish) through the same handlers.
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ArrowRight, ExternalLink, FilePenLine, Lock, Save, Table2 } from "lucide-react"
import { useForm, useFormState, useWatch, type Control, type FieldPath, type UseFormReturn } from "react-hook-form"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"

import { TENDER_WIZARD_DEPENDS, TENDER_WIZARD_FIELD_NAMES } from "@/agent/forms"
import { useAgentAction, useAgentForm } from "@/agent/registry"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState } from "@/components/common/States"
import { TenderStatusBadge } from "@/components/common/StatusBadge"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Kbd } from "@/components/ui/kbd"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { BoqEditor } from "@/components/wizard/BoqEditor"
import { useLinkedDocuments } from "@/components/wizard/documents"
import { SaveIndicator } from "@/components/wizard/SaveIndicator"
import {
  defaultCovers,
  emptyTender,
  fromTender,
  publishIssues,
  STEPS,
  stepForField,
  tenderSchema,
  toPayload,
  type Issue,
  type StepKey,
  type TenderFormValues,
} from "@/components/wizard/schema"
import { Section } from "@/components/wizard/Section"
import { Stepper, type StepState } from "@/components/wizard/Stepper"
import { BasicsStep } from "@/components/wizard/steps/BasicsStep"
import { DatesStep } from "@/components/wizard/steps/DatesStep"
import { DocumentsStep } from "@/components/wizard/steps/DocumentsStep"
import { EligibilityStep } from "@/components/wizard/steps/EligibilityStep"
import { EvaluationStep } from "@/components/wizard/steps/EvaluationStep"
import { FeesStep } from "@/components/wizard/steps/FeesStep"
import { LocationStep } from "@/components/wizard/steps/LocationStep"
import { ReviewStep } from "@/components/wizard/steps/ReviewStep"
import { TenderSummary } from "@/components/wizard/TenderSummary"
import { useAutosave } from "@/components/wizard/useAutosave"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { TenderDetail, TenderInput } from "@/lib/types"

type Warning = { field: string; message: string }

const tenderKey = (id?: string) => ["tender", id ?? "new"] as const
const FORM_FIELDS = new Set<string>(STEPS.flatMap((s) => s.fields as readonly string[]))

export default function TenderWizardPage() {
  const { id } = useParams()
  const tender = useQuery({
    queryKey: tenderKey(id),
    queryFn: () => http.get<TenderDetail>(`/tenders/${id}`),
    enabled: Boolean(id),
  })

  if (id && tender.isLoading) return <WizardSkeleton />
  if (id && tender.error) return <ErrorState error={tender.error} onRetry={() => void tender.refetch()} />
  if (tender.data && tender.data.status !== "draft") return <ReadOnlyTender tender={tender.data} />
  return <Wizard id={id} tender={tender.data} />
}

function Wizard({ id, tender }: { id?: string; tender?: TenderDetail }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const stepKey: StepKey = STEPS.find((s) => s.key === params.get("step"))?.key ?? "basics"
  const stepIndex = STEPS.findIndex((s) => s.key === stepKey)
  const step = STEPS[stepIndex]

  const form = useForm<TenderFormValues>({
    resolver: zodResolver(tenderSchema),
    defaultValues: tender ? fromTender(tender) : emptyTender(),
    mode: "onTouched",
  })
  const loadedId = useRef<string | null>(tender?.id ?? null)
  const [visited, setVisited] = useState<Set<StepKey>>(() => new Set(tender ? STEPS.map((s) => s.key) : ["basics"]))
  const [serverIssues, setServerIssues] = useState<Issue[]>([])
  const [warnings, setWarnings] = useState<Warning[]>([])
  const [creating, setCreating] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const docs = useLinkedDocuments("tender_document", "tender", id)

  const applyServerErrors = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 422) {
        for (const [field, message] of Object.entries(e.fieldErrors())) {
          if (FORM_FIELDS.has(field)) form.setError(field as FieldPath<TenderFormValues>, { type: "server", message })
        }
      }
    },
    [form],
  )

  const savePatch = useCallback(
    async (payload: TenderInput) => {
      if (!id) return
      try {
        const t = await http.patch<TenderDetail>(`/tenders/${id}`, payload)
        qc.setQueryData(tenderKey(id), t)
      } catch (e) {
        applyServerErrors(e)
        throw e
      }
    },
    [id, qc, applyServerErrors],
  )

  const autosave = useAutosave({
    form,
    enabled: Boolean(id),
    toPayload,
    save: savePatch,
    canSave: (v) => v.title.trim().length >= 5,
  })
  const { markSaved, flush } = autosave

  // A different tender resets the form; refetches of the same one don't touch what's being typed.
  const tenderId = tender?.id
  useEffect(() => {
    if (!tender) return
    if (loadedId.current !== tender.id) {
      form.reset(fromTender(tender))
      loadedId.current = tender.id
      setVisited(new Set(STEPS.map((s) => s.key)))
    }
    markSaved()
    // Only on a change of tender id: `tender` itself changes after every autosave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenderId])

  // Dependent fields: a new state clears the district, a new domain clears the category.
  // Editing a field also clears the server's publish complaint about it.
  useEffect(() => {
    const sub = form.watch((_v, { name, type }) => {
      if (type !== "change" || !name) return
      if (name === "state_code") form.setValue("district", null, { shouldDirty: true })
      if (name === "domain_key") form.setValue("category", null, { shouldDirty: true })
      const root = name.split(".")[0]
      const rootOf = (f: string) => f.split(/[.[]/)[0]
      setServerIssues((prev) => (prev.some((i) => rootOf(i.field) === root) ? prev.filter((i) => rootOf(i.field) !== root) : prev))
    })
    return () => sub.unsubscribe()
  }, [form])

  // Set from code (the agent), not typed: keep the number of covers and the cover rows in step.
  // (Typing goes through EvaluationStep's own onCovers.)
  useEffect(() => {
    const sub = form.watch((v, { name, type }) => {
      if (type === "change") return
      const rows = v.cover_details ?? []
      if (name === "covers" && v.covers && rows.length !== v.covers) {
        form.setValue("cover_details", defaultCovers(v.covers), { shouldDirty: true })
      } else if (name === "cover_details" && rows.length >= 1 && rows.length <= 3 && rows.length !== v.covers) {
        form.setValue("covers", rows.length, { shouldDirty: true, shouldValidate: true })
      }
    })
    return () => sub.unsubscribe()
  }, [form])

  const goto = useCallback(
    (key: StepKey) => {
      setVisited((prev) => new Set(prev).add(key))
      setParams((p) => {
        const next = new URLSearchParams(p)
        next.set("step", key)
        return next
      })
      window.scrollTo({ top: 0, behavior: "smooth" })
    },
    [setParams],
  )

  /** POST the first save, then continue on the edit URL. Resolves to the new tender's id, or null. */
  const create = useCallback(
    async (nextStep: StepKey): Promise<string | null> => {
      const ok = await form.trigger("title")
      if (!ok) {
        toast.error("Give the tender a title first")
        if (stepKey !== "basics") goto("basics")
        return null
      }
      setCreating(true)
      try {
        const t = await http.post<TenderDetail>("/tenders", toPayload(form.getValues()))
        qc.setQueryData(tenderKey(t.id), t)
        loadedId.current = t.id
        void qc.invalidateQueries({ queryKey: ["tenders", "mine"] })
        toast.success("Draft created", { description: "Changes now save automatically." })
        navigate(`/manage/tenders/${t.id}/edit?step=${nextStep}`, { replace: true })
        return t.id
      } catch (e) {
        applyServerErrors(e)
        toast.error(e instanceof ApiError ? e.message : "Couldn't create the draft")
        return null
      } finally {
        setCreating(false)
      }
    },
    [form, goto, navigate, qc, stepKey, applyServerErrors],
  )

  /** Save now. Resolves to the tender's id when saved, or null. */
  const saveDraft = useCallback(async (): Promise<string | null> => {
    if (!id) return create(stepKey)
    const ok = await flush()
    if (ok) toast.success("Draft saved")
    else if (form.getValues("title").trim().length < 5) toast.error("Give the tender a title of at least 5 characters")
    else toast.error("Couldn't save the draft")
    return ok ? id : null
  }, [id, create, stepKey, flush, form])

  const next = async (): Promise<boolean> => {
    const fields = step.fields as readonly FieldPath<TenderFormValues>[]
    if (fields.length && !(await form.trigger([...fields]))) {
      toast.error("Fix the highlighted fields to continue")
      return false
    }
    const target = STEPS[Math.min(stepIndex + 1, STEPS.length - 1)].key
    if (!id) return Boolean(await create(target))
    goto(target)
    return true
  }

  /** Publish the draft. Resolves to null when published, otherwise to why not (the server's own issues when it
   * refused, so the agent can ask for exactly what is missing). */
  const publish = async (): Promise<{ message: string; issues: Issue[] } | null> => {
    if (!id) return { message: "Save the draft before publishing.", issues: [] }
    setPublishing(true)
    try {
      if (!(await flush())) {
        toast.error("Save the latest changes before publishing")
        const issues = Object.entries(fieldErrors([...FORM_FIELDS])).map(([field, message]) => ({
          field,
          message,
          step: stepForField(field),
        }))
        return { message: "The latest changes couldn't be saved, so the tender wasn't published.", issues }
      }
      const res = await http.post<{ tender: TenderDetail; warnings: Warning[] }>(`/tenders/${id}/publish`)
      setServerIssues([])
      setWarnings(res.warnings ?? [])
      qc.setQueryData(tenderKey(id), res.tender)
      void qc.invalidateQueries({ queryKey: ["tenders", "mine"] })
      toast.success("Tender published", {
        description: res.warnings?.length ? res.warnings.map((w) => w.message).join(" · ") : "Bidders can now see it.",
      })
      navigate(`/tenders/${id}`)
      return null
    } catch (e) {
      if (e instanceof ApiError && e.code === "publish_validation") {
        const details = Array.isArray(e.details) ? (e.details as Warning[]) : []
        const issues = details.map((d) => ({ field: d.field, message: d.message, step: stepForField(d.field) }))
        setServerIssues(issues)
        for (const d of details) {
          if (FORM_FIELDS.has(d.field)) form.setError(d.field as FieldPath<TenderFormValues>, { type: "server", message: d.message })
        }
        setVisited(new Set(STEPS.map((s) => s.key)))
        toast.error("Publishing was blocked", { description: `${issues.length} ${issues.length === 1 ? "issue" : "issues"} to fix.` })
        return { message: "The server refused to publish the tender.", issues }
      }
      const message = e instanceof ApiError ? e.message : "Couldn't publish the tender"
      toast.error(message)
      return { message, issues: [] }
    } finally {
      setPublishing(false)
    }
  }

  // The UI agent: this form (with its own validation and autosave) and the buttons below.
  const fieldErrors = (names: readonly string[]) => {
    const out: Record<string, string> = {}
    for (const name of names) {
      const message = form.getFieldState(name as FieldPath<TenderFormValues>).error?.message
      if (message) out[name] = message
    }
    return out
  }
  useAgentForm("tender_wizard", form, {
    fields: TENDER_WIZARD_FIELD_NAMES,
    dependsOn: TENDER_WIZARD_DEPENDS,
    autosaves: Boolean(id),
    step: () => stepKey,
    reveal: (names) => {
      const steps = names.map(stepForField)
      if (steps.length && !steps.includes(stepKey)) goto(steps[0])
    },
    save: () => (id ? flush() : Promise.resolve(false)),
  })
  useAgentAction("tender.goto_step", ({ step: target }) => {
    const found = STEPS.find((s) => s.key === target)
    if (!found) return { ok: false, message: `Unknown step. Steps: ${STEPS.map((s) => s.key).join(", ")}` }
    goto(found.key)
    return { ok: true, detail: { step: found.key } }
  })
  useAgentAction("tender.next", async () => {
    const ok = await next()
    return ok
      ? { ok: true }
      : { ok: false, message: "This step has errors to fix first.", detail: { errors: fieldErrors(step.fields as readonly string[]) } }
  })
  useAgentAction("tender.save_draft", async () => {
    const saved = await saveDraft()
    return saved
      ? { ok: true, path: `/manage/tenders/${saved}/edit`, detail: { tender_id: saved } }
      : { ok: false, message: "The draft wasn't saved.", detail: { errors: fieldErrors(["title"]) } }
  })
  useAgentAction(
    "tender.publish",
    async () => {
      if (!id) return { ok: false, message: "Save the draft before publishing." }
      const failed = await publish()
      if (!failed) return { ok: true, path: `/tenders/${id}` }
      // The server's reasons when it gave them; the form's own checklist otherwise.
      const issues = (failed.issues.length ? failed.issues : publishIssues(form.getValues())).map((i) => ({
        field: i.field,
        step: i.step,
        message: i.message,
      }))
      return { ok: false, message: failed.message, detail: { issues } }
    },
    can("tender.publish"),
  )

  // ⌘S / Ctrl+S saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault()
        void saveDraft()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [saveDraft])

  // Warn before leaving an unsaved new draft or while a save is in flight.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (autosave.status === "saving" || (!id && form.formState.isDirty)) e.preventDefault()
    }
    window.addEventListener("beforeunload", onUnload)
    return () => window.removeEventListener("beforeunload", onUnload)
  }, [autosave.status, id, form])

  const isLast = stepIndex === STEPS.length - 1

  return (
    <div className="pb-4">
      <PageHeader
        eyebrow={
          id ? (
            <span className="flex items-center gap-2">
              Draft tender
              {tender?.reference_no && <span className="font-mono normal-case text-muted-foreground">· {tender.reference_no}</span>}
            </span>
          ) : (
            "New tender"
          )
        }
        title={<LiveTitle control={form.control} />}
        description={step.description}
        actions={
          <>
            <SaveIndicator
              status={autosave.status}
              savedAt={autosave.savedAt}
              onRetry={() => void flush()}
              idleText={id ? "All changes saved" : "Not saved yet"}
            />
            {id && (
              <Button asChild variant="outline" size="sm">
                <Link to={`/tenders/${id}`}>
                  <ExternalLink /> Preview
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[270px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-20 lg:self-start">
          <WizardStepper
            form={form}
            current={stepKey}
            visited={visited}
            serverIssues={serverIssues}
            documentsCount={docs.data?.length ?? 0}
            onSelect={goto}
          />
        </aside>

        <form noValidate onSubmit={(e) => e.preventDefault()} className="min-w-0 space-y-4" aria-label="Tender form">
          <Card>
            <CardContent className="space-y-6">
              <div className="flex items-center gap-3">
                <Badge variant="outline" className="tabular">
                  Step {stepIndex + 1} of {STEPS.length}
                </Badge>
                <h2 className="text-lg font-semibold tracking-tight">{step.label}</h2>
              </div>
              {stepKey === "basics" && <BasicsStep form={form} />}
              {stepKey === "location" && <LocationStep form={form} />}
              {stepKey === "dates" && <DatesStep form={form} />}
              {stepKey === "fees" && <FeesStep form={form} />}
              {stepKey === "eligibility" && <EligibilityStep form={form} />}
              {stepKey === "boq" && (
                <Section
                  title="Bill of quantities"
                  icon={<Table2 />}
                  description="Bidders quote a rate against every line. Amounts and GST are computed for you."
                >
                  <BoqStep form={form} />
                </Section>
              )}
              {stepKey === "evaluation" && <EvaluationStep form={form} />}
              {stepKey === "documents" && <DocumentsStep tenderId={id} onSaveFirst={() => void create("documents")} saving={creating} />}
              {stepKey === "review" && (
                <ReviewContainer
                  control={form.control}
                  serverIssues={serverIssues}
                  warnings={warnings}
                  documentsCount={id ? (docs.data?.length ?? 0) : undefined}
                  onGoto={goto}
                  canPublish={can("tender.publish")}
                  onPublish={async () => {
                    await publish()
                  }}
                  publishing={publishing}
                  saved={Boolean(id)}
                />
              )}
            </CardContent>
          </Card>

          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-background/85 p-2.5 shadow-lg shadow-foreground/5 backdrop-blur-md">
            <Button type="button" variant="ghost" onClick={() => goto(STEPS[Math.max(stepIndex - 1, 0)].key)} disabled={stepIndex === 0}>
              <ArrowLeft /> Back
            </Button>
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted-foreground xl:inline">
                <Kbd>⌘</Kbd> <Kbd>S</Kbd> saves
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => void saveDraft()}
                disabled={creating || autosave.status === "saving"}
                data-agent-action="tender.save_draft"
              >
                {creating ? <Spinner /> : <Save />} Save draft
              </Button>
              {!isLast && (
                <Button type="button" onClick={() => void next()} disabled={creating} data-agent-action="tender.next">
                  <span className="hidden sm:inline">Next: {STEPS[stepIndex + 1].label}</span>
                  <span className="sm:hidden">Next</span>
                  <ArrowRight />
                </Button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

function LiveTitle({ control }: { control: Control<TenderFormValues> }) {
  const title = useWatch({ control, name: "title" })
  return <span className="line-clamp-2">{title?.trim() || "Untitled tender"}</span>
}

function BoqStep({ form }: { form: UseFormReturn<TenderFormValues> }) {
  const estimated = useWatch({ control: form.control, name: "estimated_value" })
  return <BoqEditor control={form.control} estimatedValue={estimated} />
}

/** Stepper with per-step completion and error state, recomputed from live values. */
function WizardStepper({
  form,
  current,
  visited,
  serverIssues,
  documentsCount,
  onSelect,
}: {
  form: UseFormReturn<TenderFormValues>
  current: StepKey
  visited: Set<StepKey>
  serverIssues: Issue[]
  documentsCount: number
  onSelect: (key: StepKey) => void
}) {
  const watched = useWatch({ control: form.control }) as TenderFormValues
  const values = useDeferredValue(watched)
  const { errors } = useFormState({ control: form.control })
  const issues = useMemo(() => publishIssues(values), [values])

  const { states, counts } = useMemo(() => {
    const states: Partial<Record<StepKey, StepState>> = {}
    const counts: Partial<Record<StepKey, number>> = {}
    for (const s of STEPS) {
      const fields = s.fields as readonly string[]
      const seen = visited.has(s.key)
      const hasError = fields.some((f) => f in errors) || serverIssues.some((i) => i.step === s.key)
      const open = issues.filter((i) => i.step === s.key).length + serverIssues.filter((i) => i.step === s.key).length
      counts[s.key] = seen ? open : 0
      if (hasError && seen) states[s.key] = "error"
      else if (s.key === "review") states[s.key] = "todo"
      else if (s.key === "documents") states[s.key] = documentsCount > 0 ? "complete" : "todo"
      else if (seen && s.key !== current) states[s.key] = open === 0 ? "complete" : "warning"
      else states[s.key] = "todo"
    }
    return { states, counts }
  }, [errors, serverIssues, issues, visited, documentsCount, current])

  return (
    <Stepper steps={STEPS} current={current} states={states} issueCounts={counts} onSelect={onSelect} agentAction="tender.goto_step" />
  )
}

function ReviewContainer({
  control,
  serverIssues,
  ...rest
}: {
  control: Control<TenderFormValues>
  serverIssues: Issue[]
  warnings: Warning[]
  documentsCount?: number
  onGoto: (step: StepKey) => void
  canPublish: boolean
  onPublish: () => Promise<void>
  publishing: boolean
  saved: boolean
}) {
  const values = useWatch({ control }) as TenderFormValues
  const issues = useMemo(() => {
    const client = publishIssues(values)
    const seen = new Set(client.map((i) => `${i.field}|${i.message}`))
    return [...client, ...serverIssues.filter((i) => !seen.has(`${i.field}|${i.message}`))]
  }, [values, serverIssues])
  return <ReviewStep values={values} issues={issues} {...rest} />
}

function ReadOnlyTender({ tender }: { tender: TenderDetail }) {
  const values = useMemo(() => fromTender(tender), [tender])
  const canCorrigendum = tender.status === "published"
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<span className="font-mono normal-case">{tender.reference_no}</span>}
        title={tender.title}
        actions={
          <>
            <TenderStatusBadge status={tender.status} />
            <Button asChild variant="outline" size="sm">
              <Link to={`/tenders/${tender.id}`}>
                <ExternalLink /> Open tender page
              </Link>
            </Button>
          </>
        }
      />
      <Alert>
        <Lock />
        <AlertTitle>
          This tender is {tender.status === "published" ? "published" : tender.status.replaceAll("_", " ")}, so it can't be edited here
        </AlertTitle>
        <AlertDescription>
          {canCorrigendum
            ? "Dates, value, EMD, description, eligibility and period of work can change through a corrigendum. Bidders are notified of every corrigendum."
            : "Only draft tenders can be edited."}
        </AlertDescription>
        {canCorrigendum && (
          <AlertAction>
            <Button asChild size="sm">
              <Link to={`/manage/tenders?corrigendum=${tender.id}`}>
                <FilePenLine /> Issue corrigendum
              </Link>
            </Button>
          </AlertAction>
        )}
      </Alert>
      <TenderSummary values={values} />
    </div>
  )
}

function WizardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading tender">
      <div className="space-y-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-2/3" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[270px_1fr]">
        <div className="space-y-2">
          {STEPS.map((s) => (
            <Skeleton key={s.key} className="h-11 w-full" />
          ))}
        </div>
        <Skeleton className="h-[520px] w-full rounded-xl" />
      </div>
    </div>
  )
}
