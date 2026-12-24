// What the UI agent is doing, inside its chat answer: thinking, the plan with live step status, the actions it
// took (kind, result, time and where each value came from), checks and logs, what it waits for, and the run's
// models, tokens and cost. Simple shows the gist; Detailed adds arguments, reasons, phases and every log line.
import { useState, type ReactNode } from "react"
import {
  AlertTriangle,
  Ban,
  Bot,
  Brain,
  Check,
  ChevronDown,
  Circle,
  CircleHelp,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  X,
  type LucideIcon,
} from "lucide-react"

import type { AgentLog, AgentRunState, AgentToolCall } from "@/agent/agentReducer"
import { isFinished } from "@/agent/agentReducer"
import { setAgentDetailed, useAgentDetailed } from "@/agent/store"
import { Button } from "@/components/ui/button"
import type { AgentInterrupt, AgentPlanStep, AgentPlanValue, AgentStepStatus, AgentValueSource } from "@/lib/types"
import { cn } from "@/lib/utils"

const SOURCE: Record<AgentValueSource, { label: string; className: string; title: string }> = {
  you: { label: "You", className: "border-primary/30 bg-primary/5 text-primary", title: "From your message" },
  tenderhub: { label: "TenderHub", className: "border-success/30 bg-success/5 text-success", title: "Read from TenderHub" },
  calculated: { label: "Calculated", className: "border-warning/40 bg-warning/10 text-amber-700 dark:text-amber-300", title: "Worked out by the agent" },
  memory: { label: "Memory", className: "border-saffron/40 bg-saffron/10 text-foreground", title: "From what the assistant remembers about you" },
  knowledge: { label: "Knowledge", className: "border-border bg-muted text-muted-foreground", title: "From the knowledge base" },
}

const KIND: Record<AgentToolCall["kind"], { label: string; title: string }> = {
  app: { label: "in page", title: "Carried out by the page itself" },
  data: { label: "data", title: "A read-only lookup" },
  browser: { label: "Playwright", title: "Typed or clicked in this tab by Playwright MCP" },
}

const STEP_ICON: Record<AgentStepStatus, { icon: LucideIcon; className: string; label: string }> = {
  pending: { icon: Circle, className: "text-muted-foreground/60", label: "Pending" },
  running: { icon: Loader2, className: "animate-spin text-primary", label: "Running" },
  done: { icon: Check, className: "text-success", label: "Done" },
  failed: { icon: X, className: "text-destructive", label: "Failed" },
  skipped: { icon: SkipForward, className: "text-muted-foreground", label: "Skipped" },
  waiting: { icon: CircleHelp, className: "text-warning", label: "Waiting for you" },
}

const LOG_ICON: Record<AgentLog["level"], { icon: LucideIcon; className: string }> = {
  info: { icon: Circle, className: "text-muted-foreground/70 size-2!" },
  check: { icon: ShieldCheck, className: "text-success" },
  warning: { icon: AlertTriangle, className: "text-warning" },
  blocked: { icon: ShieldAlert, className: "text-destructive" },
}

function headline(run: AgentRunState): { text: string; icon: LucideIcon; className: string } {
  switch (run.phase) {
    case "starting":
      return { text: "Getting ready…", icon: Loader2, className: "animate-spin text-primary" }
    case "running":
      return { text: "Agent is working…", icon: Loader2, className: "animate-spin text-primary" }
    case "waiting":
      return { text: "Waiting for you", icon: CircleHelp, className: "text-warning" }
    case "done": {
      const n = run.tools.length
      return { text: n ? `Done · ${n} ${n === 1 ? "action" : "actions"}` : "Done", icon: Check, className: "text-success" }
    }
    case "cancelled":
      return { text: "Stopped", icon: Ban, className: "text-muted-foreground" }
    case "blocked":
      return { text: "Blocked by a guardrail", icon: ShieldAlert, className: "text-destructive" }
    case "failed":
      return { text: "Didn't finish", icon: X, className: "text-destructive" }
  }
}

const show = (v: unknown) => (v == null || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v))
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 1)
  } catch {
    return json
  }
}

export function SourceBadge({ source }: { source: AgentValueSource }) {
  const meta = SOURCE[source] ?? SOURCE.knowledge
  return (
    <span title={meta.title} className={cn("inline-flex h-4 items-center rounded border px-1 text-[10px] leading-none font-medium", meta.className)}>
      {meta.label}
    </span>
  )
}

function Values({ values }: { values: AgentPlanValue[] }) {
  return (
    <dl className="mt-1 space-y-0.5">
      {values.map((v) => (
        <div key={v.field} className="flex min-w-0 items-baseline gap-1.5 text-[11px]">
          <dt className="shrink-0 text-muted-foreground">{v.label}</dt>
          <dd className="min-w-0 flex-1 truncate font-medium" title={show(v.value)}>
            {show(v.value)}
          </dd>
          <SourceBadge source={v.source} />
        </div>
      ))}
    </dl>
  )
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="space-y-1">
      <div className="flex items-center gap-2">
        <h4 className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h4>
        {aside}
      </div>
      {children}
    </section>
  )
}

function PlanStepRow({ step, detailed }: { step: AgentPlanStep; detailed: boolean }) {
  const meta = STEP_ICON[step.status] ?? STEP_ICON.pending
  const Icon = meta.icon
  return (
    <li className="flex gap-2">
      <Icon className={cn("mt-0.5 size-3.5 shrink-0", meta.className)} aria-label={meta.label} />
      <div className="min-w-0 flex-1">
        <p className={cn("text-xs", step.status === "skipped" && "text-muted-foreground line-through")}>
          {step.label}
          {step.risk !== "low" && (
            <span
              className={cn(
                "ml-1.5 rounded px-1 text-[10px] font-medium",
                step.risk === "blocked" ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-amber-700 dark:text-amber-300",
              )}
            >
              {step.risk === "blocked" ? "blocked" : "needs approval"}
            </span>
          )}
        </p>
        {detailed && step.reason && <p className="text-[11px] text-muted-foreground">{step.reason}</p>}
        {detailed && step.values && step.values.length > 0 && <Values values={step.values} />}
      </div>
    </li>
  )
}

function ActionRow({ call, detailed, sources }: { call: AgentToolCall; detailed: boolean; sources: AgentValueSource[] }) {
  const [open, setOpen] = useState(false)
  const failed = call.ok === false
  return (
    <li className="rounded-md border bg-background/60 px-2 py-1.5">
      <div className="flex items-center gap-1.5">
        {call.running ? (
          <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-label="Running" />
        ) : failed ? (
          <X className="size-3 shrink-0 text-destructive" aria-label="Failed" />
        ) : (
          <Check className="size-3 shrink-0 text-success" aria-label="Done" />
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={call.label}>
          {call.label}
        </span>
        {sources.map((s) => (
          <SourceBadge key={s} source={s} />
        ))}
        <span
          className={cn(
            "rounded px-1 text-[10px]",
            call.kind === "browser" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
          )}
          title={KIND[call.kind].title}
        >
          {KIND[call.kind].label}
        </span>
        {call.durationMs != null && <span className="text-[10px] text-muted-foreground tabular">{(call.durationMs / 1000).toFixed(1)}s</span>}
      </div>
      {call.result && !detailed && (
        <p className={cn("mt-0.5 truncate text-[11px]", failed ? "text-destructive" : "text-muted-foreground")} title={call.result}>
          {call.result}
        </p>
      )}
      {detailed && (
        <div className="mt-1 space-y-1">
          <p className="font-mono text-[10px] text-muted-foreground">{call.name}</p>
          {call.args && (
            <button type="button" className="block w-full text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              <pre
                className={cn(
                  "overflow-x-auto rounded bg-muted/60 p-1.5 font-mono text-[10px] leading-snug whitespace-pre-wrap break-all",
                  !open && "line-clamp-3",
                )}
              >
                {open ? pretty(call.args) : clip(call.args, 400)}
              </pre>
            </button>
          )}
          {call.result && (
            <p className={cn("text-[11px] break-words", failed ? "text-destructive" : "text-muted-foreground")}>→ {clip(call.result, 600)}</p>
          )}
        </div>
      )}
    </li>
  )
}

/** An approval the run waits for: what it will do, the values, and Approve / Reject. */
export function ApprovalCard({
  interrupt,
  onRespond,
  busy,
}: {
  interrupt: Extract<AgentInterrupt, { kind: "approval" }>
  onRespond: (decision: "approve" | "reject") => void
  busy?: boolean
}) {
  return (
    <div className="rounded-lg border border-warning/40 bg-warning/5 p-2.5" role="group" aria-label="Approval needed">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold">{interrupt.title}</p>
          {interrupt.summary && <p className="mt-0.5 text-xs text-muted-foreground">{interrupt.summary}</p>}
          {interrupt.values && interrupt.values.length > 0 && <Values values={interrupt.values} />}
        </div>
      </div>
      <div className="mt-2 flex justify-end gap-1.5">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => onRespond("reject")}>
          <X /> Reject
        </Button>
        <Button type="button" size="xs" disabled={busy} onClick={() => onRespond("approve")}>
          <Check /> Approve
        </Button>
      </div>
    </div>
  )
}

export function AgentActivity({
  run,
  onRespond,
}: {
  run: AgentRunState
  /** Approve or reject a pending approval. */
  onRespond?: (decision: "approve" | "reject") => void
}) {
  const detailed = useAgentDetailed()
  const live = !isFinished(run)
  const [openPick, setOpenPick] = useState<boolean | null>(null)
  const open = openPick ?? live
  const head = headline(run)
  const HeadIcon = head.icon

  const steps = run.plan?.steps ?? []
  const valueSources = (stepId?: string): AgentValueSource[] => {
    const values = steps.find((s) => s.id === stepId)?.values ?? []
    return [...new Set(values.map((v) => v.source))]
  }
  const logs = detailed ? run.logs : run.logs.filter((l) => l.level !== "info")
  const thinking = run.thinking.trim()
  const thinkingShown = detailed ? thinking : thinking.split("\n").filter(Boolean).slice(-2).join("\n")
  const cost = run.cost
  const waitingFor = run.phase === "waiting" ? run.interrupt : null

  return (
    <div className="rounded-xl border bg-muted/30 text-xs" data-testid="agent-activity">
      <div className="flex items-center gap-1.5 px-2.5 py-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          onClick={() => setOpenPick(!open)}
          aria-expanded={open}
        >
          <Bot className="size-3.5 shrink-0 text-primary" />
          <HeadIcon className={cn("size-3 shrink-0", head.className)} />
          <span className="truncate font-medium">{head.text}</span>
          <ChevronDown className={cn("ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <div className="flex shrink-0 rounded-md border bg-background p-0.5" role="group" aria-label="Log detail">
          {(["Simple", "Detailed"] as const).map((label) => {
            const on = (label === "Detailed") === detailed
            return (
              <button
                key={label}
                type="button"
                aria-pressed={on}
                onClick={() => setAgentDetailed(label === "Detailed")}
                className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>

      {open && (
        <div className="space-y-2.5 border-t px-2.5 py-2">
          {detailed && run.phases.length > 0 && (
            <ol className="flex flex-wrap gap-1" aria-label="Phases">
              {run.phases.map((p, i) => (
                <li
                  key={`${p.name}${i}`}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px]",
                    p.status === "running" && "border-primary/30 text-primary",
                    p.status === "failed" && "border-destructive/30 text-destructive",
                    p.status === "ok" && "text-muted-foreground",
                  )}
                >
                  {p.status === "running" ? <Loader2 className="size-2.5 animate-spin" /> : p.status === "failed" ? <X className="size-2.5" /> : <Check className="size-2.5" />}
                  {p.label}
                </li>
              ))}
            </ol>
          )}

          {thinkingShown && (
            <Section title="Thinking" aside={<Brain className="size-3 text-muted-foreground" />}>
              <p className={cn("text-[11px] whitespace-pre-wrap text-muted-foreground italic", detailed && "max-h-40 overflow-y-auto")}>{thinkingShown}</p>
            </Section>
          )}

          {run.plan && (
            <Section title="Plan">
              {run.plan.summary && <p className="text-xs">{run.plan.summary}</p>}
              {steps.length > 0 && (
                <ol className="space-y-1">
                  {steps.map((s) => (
                    <PlanStepRow key={s.id} step={s} detailed={detailed} />
                  ))}
                </ol>
              )}
            </Section>
          )}

          {run.tools.length > 0 && (
            <Section title="Actions">
              <ol className="space-y-1">
                {run.tools.map((t) => (
                  <ActionRow key={t.id} call={t} detailed={detailed} sources={valueSources(t.stepId)} />
                ))}
              </ol>
            </Section>
          )}

          {logs.length > 0 && (
            <Section title={detailed ? "Checks and logs" : "Checks"}>
              <ul className="space-y-0.5">
                {logs.map((l, i) => {
                  const meta = LOG_ICON[l.level]
                  const Icon = meta.icon
                  return (
                    <li key={i} className="flex items-start gap-1.5 text-[11px]">
                      <Icon className={cn("mt-0.5 size-3 shrink-0", meta.className)} />
                      <span className={cn(l.level === "blocked" ? "text-destructive" : "text-muted-foreground")}>{l.text}</span>
                    </li>
                  )
                })}
              </ul>
            </Section>
          )}

          {run.error && run.phase === "failed" && (
            <p className="text-[11px] text-destructive">
              {run.error.message}
              {detailed && <span className="ml-1 font-mono opacity-70">({run.error.code})</span>}
            </p>
          )}

          {(cost || run.runId) && (
            <footer className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t pt-1.5 text-[10px] text-muted-foreground">
              {cost && cost.models.length > 0 && <span className="truncate">{cost.models.join(", ")}</span>}
              {cost && (
                <span className="tabular">
                  {cost.input_tokens.toLocaleString()} in · {cost.output_tokens.toLocaleString()} out
                </span>
              )}
              {cost && <span className="tabular">${cost.usd.toFixed(4)}</span>}
              {run.runId && (
                <span className="ml-auto font-mono" title={detailed ? run.runId : undefined}>
                  run {detailed ? run.runId : run.runId.slice(0, 8)}
                </span>
              )}
            </footer>
          )}
        </div>
      )}

      {waitingFor && (
        <div className="border-t px-2.5 py-2">
          <h4 className="mb-1 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">Waiting for you</h4>
          {waitingFor.kind === "approval" ? (
            <ApprovalCard interrupt={waitingFor} onRespond={(d) => onRespond?.(d)} busy={!onRespond} />
          ) : waitingFor.kind === "question" ? (
            <p className="flex items-start gap-1.5 text-xs">
              <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span>
                <span className="whitespace-pre-line">{waitingFor.text}</span>
                <span className="block text-[11px] text-muted-foreground">Reply below to answer.</span>
              </span>
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
