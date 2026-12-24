import { AlertCircle, Check } from "lucide-react"

import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"

export type StepState = "todo" | "complete" | "error" | "warning"

export interface StepperItem<K extends string = string> {
  key: K
  label: string
  description?: string
}

/** Vertical step list on desktop, compact progress strip on small screens. */
export function Stepper<K extends string>({
  steps,
  current,
  states,
  issueCounts = {},
  onSelect,
  agentAction,
  className,
}: {
  steps: readonly StepperItem<K>[]
  current: K
  states: Partial<Record<K, StepState>>
  issueCounts?: Partial<Record<K, number>>
  onSelect: (key: K) => void
  /** The UI agent's action id for moving between steps; its browser executor clicks these buttons. */
  agentAction?: string
  className?: string
}) {
  const index = Math.max(
    0,
    steps.findIndex((s) => s.key === current),
  )
  const done = steps.filter((s) => states[s.key] === "complete").length
  const pct = Math.round((done / steps.length) * 100)
  return (
    <nav aria-label="Form steps" className={className}>
      {/* Mobile */}
      <div className="space-y-2 lg:hidden">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">
            Step {index + 1} of {steps.length}: {steps[index]?.label}
          </span>
          <span className="text-muted-foreground tabular">{pct}%</span>
        </div>
        <Progress value={pct} className="h-1.5" />
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {steps.map((s, i) => (
            <button
              key={s.key}
              type="button"
              onClick={() => onSelect(s.key)}
              data-agent-action={agentAction}
              data-agent-key={agentAction ? s.key : undefined}
              aria-current={s.key === current ? "step" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                s.key === current ? "border-primary bg-primary text-primary-foreground" : "bg-card",
                states[s.key] === "error" && s.key !== current && "border-destructive/40 text-destructive",
              )}
            >
              <span className="tabular">{i + 1}</span>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Desktop */}
      <div className="hidden lg:block">
        <div className="mb-4 space-y-1.5 px-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Completion</span>
            <span className="tabular font-medium text-foreground">{pct}%</span>
          </div>
          <Progress value={pct} className="h-1.5" />
        </div>
        <ol className="relative space-y-1">
          {steps.map((s, i) => {
            const state = states[s.key] ?? "todo"
            const active = s.key === current
            const count = issueCounts[s.key] ?? 0
            return (
              <li key={s.key} className="relative">
                {i < steps.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-10 left-[1.375rem] h-[calc(100%-1.75rem)] w-px",
                      state === "complete" ? "bg-primary/50" : "bg-border",
                    )}
                  />
                )}
                <button
                  type="button"
                  onClick={() => onSelect(s.key)}
                  data-agent-action={agentAction}
                  data-agent-key={agentAction ? s.key : undefined}
                  aria-current={active ? "step" : undefined}
                  className={cn(
                    "group flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left transition-colors",
                    active ? "bg-primary/8 ring-1 ring-primary/20" : "hover:bg-muted/60",
                  )}
                >
                  <span
                    className={cn(
                      "relative z-10 mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular transition-colors",
                      state === "complete" && "border-primary bg-primary text-primary-foreground",
                      state === "error" && "border-destructive bg-destructive/10 text-destructive",
                      state === "warning" && "border-warning bg-warning/15 text-warning-foreground dark:text-warning",
                      state === "todo" && (active ? "border-primary bg-background text-primary" : "bg-background text-muted-foreground"),
                    )}
                  >
                    {state === "complete" ? (
                      <Check className="size-3.5" />
                    ) : state === "error" ? (
                      <AlertCircle className="size-3.5" />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("flex items-center gap-2 text-sm font-medium", active && "text-primary")}>
                      {s.label}
                      {count > 0 && (
                        <span
                          className={cn(
                            "rounded-full px-1.5 text-[10px] font-semibold tabular",
                            state === "error" ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning-foreground dark:text-warning",
                          )}
                          aria-label={`${count} to fix`}
                        >
                          {count}
                        </span>
                      )}
                    </span>
                    {s.description && <span className="block truncate text-xs text-muted-foreground">{s.description}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </div>
    </nav>
  )
}
