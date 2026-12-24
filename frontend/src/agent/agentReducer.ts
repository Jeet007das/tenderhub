// One agent run as the chat shows it, folded from its AG-UI events (pure, so it is easy to test): thinking,
// plan with live step status, tool calls with arguments and results, checks and logs, cost, and what the run is
// waiting for. A run spans several streams (one per resume); the state carries over between them.
import type { AgentCost, AgentInterrupt, AgentOutcome, AgentPlan, AgentRunOut, AgentStepOut } from "@/lib/types"

export type AgentPhase = "starting" | "running" | "waiting" | "done" | "failed" | "cancelled" | "blocked"

export interface AgentToolCall {
  id: string
  name: string
  kind: "app" | "data" | "browser"
  label: string
  args: string
  stepId?: string
  ok?: boolean
  result?: string
  durationMs?: number
  running: boolean
}

export interface AgentLog {
  level: "info" | "check" | "warning" | "blocked"
  text: string
  stepId?: string
}

export interface AgentPhaseStep {
  name: string
  label: string
  status: "running" | "ok" | "failed" | "skipped"
}

export interface AgentRunState {
  runId: string | null
  threadId: string | null
  messageId: string | null
  phase: AgentPhase
  thinking: string
  phases: AgentPhaseStep[]
  plan: AgentPlan | null
  tools: AgentToolCall[]
  logs: AgentLog[]
  cost: AgentCost | null
  /** A pending approval or question (action interrupts are run at once and never wait here). */
  interrupt: AgentInterrupt | null
  outcome: AgentOutcome | null
  error: { code: string; message: string } | null
  ticket: string | null
  ticketExpiresIn: number
}

export const initialAgentRun: AgentRunState = {
  runId: null,
  threadId: null,
  messageId: null,
  phase: "starting",
  thinking: "",
  phases: [],
  plan: null,
  tools: [],
  logs: [],
  cost: null,
  interrupt: null,
  outcome: null,
  error: null,
  ticket: null,
  ticketExpiresIn: 0,
}

type Data = Record<string, unknown>

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback)
const num = (v: unknown) => (typeof v === "number" ? v : undefined)

function patchTool(state: AgentRunState, id: string, fn: (t: AgentToolCall) => AgentToolCall): AgentRunState {
  return { ...state, tools: state.tools.map((t) => (t.id === id ? fn(t) : t)) }
}

/** Fold one SSE event (AG-UI type + data) into the run. Unknown events leave it unchanged. */
export function agentReducer(state: AgentRunState, type: string, raw: unknown): AgentRunState {
  const d = (raw ?? {}) as Data
  switch (type) {
    case "RUN_STARTED":
      return {
        ...state,
        runId: str(d.run_id, state.runId ?? "") || state.runId,
        threadId: str(d.thread_id) || state.threadId,
        messageId: str(d.message_id) || state.messageId,
        ticket: str(d.ticket) || state.ticket,
        ticketExpiresIn: num(d.ticket_expires_in) ?? state.ticketExpiresIn,
        phase: "running",
        interrupt: null,
        outcome: null,
        error: null,
      }
    case "STEP_STARTED": {
      const name = str(d.step_name, "step")
      const label = str(d.label, name)
      const phases = state.phases.some((p) => p.name === name && p.status === "running")
        ? state.phases
        : [...state.phases, { name, label, status: "running" as const }]
      return { ...state, phases }
    }
    case "STEP_FINISHED": {
      const name = str(d.step_name, "step")
      const status = (["ok", "failed", "skipped"].includes(str(d.status)) ? d.status : "ok") as AgentPhaseStep["status"]
      let done = false
      const phases = [...state.phases]
      for (let i = phases.length - 1; i >= 0; i--) {
        if (phases[i].name === name && phases[i].status === "running") {
          phases[i] = { ...phases[i], status, label: str(d.label, phases[i].label) }
          done = true
          break
        }
      }
      if (!done) phases.push({ name, label: str(d.label, name), status })
      return { ...state, phases }
    }
    case "REASONING_MESSAGE_CONTENT":
      return { ...state, thinking: state.thinking + str(d.delta) }
    case "REASONING_END":
      return state.thinking && !state.thinking.endsWith("\n") ? { ...state, thinking: `${state.thinking}\n` } : state
    case "STATE_SNAPSHOT":
      return {
        ...state,
        plan: d.plan === undefined ? state.plan : ((d.plan as AgentPlan | null) ?? null),
        cost: (d.cost as AgentCost | undefined) ?? state.cost,
      }
    case "TOOL_CALL_START": {
      const id = str(d.tool_call_id)
      if (!id) return state
      const kind = (["app", "data", "browser"].includes(str(d.kind)) ? d.kind : "data") as AgentToolCall["kind"]
      const call: AgentToolCall = {
        id,
        name: str(d.tool_call_name, "tool"),
        kind,
        label: str(d.label) || str(d.tool_call_name, "tool"),
        args: "",
        stepId: str(d.step_id) || undefined,
        running: true,
      }
      return { ...state, tools: [...state.tools.filter((t) => t.id !== id), call] }
    }
    case "TOOL_CALL_ARGS":
      return patchTool(state, str(d.tool_call_id), (t) => ({ ...t, args: t.args + str(d.delta) }))
    case "TOOL_CALL_END":
      return state
    case "TOOL_CALL_RESULT":
      return patchTool(state, str(d.tool_call_id), (t) => ({
        ...t,
        running: false,
        ok: d.ok !== false,
        result: typeof d.content === "string" ? d.content : JSON.stringify(d.content ?? ""),
        durationMs: num(d.duration_ms),
      }))
    case "CUSTOM": {
      const name = str(d.name)
      const value = (d.value ?? {}) as Data
      if (name === "log") {
        const level = (["info", "check", "warning", "blocked"].includes(str(value.level)) ? value.level : "info") as AgentLog["level"]
        return { ...state, logs: [...state.logs, { level, text: str(value.text), stepId: str(value.step_id) || undefined }] }
      }
      return state
    }
    case "RUN_FINISHED": {
      const outcome = (str(d.outcome) || "success") as AgentOutcome
      const interrupt = (d.interrupt as AgentInterrupt | undefined) ?? null
      const phase: AgentPhase =
        outcome === "interrupt"
          ? interrupt?.kind === "action"
            ? "running"
            : "waiting"
          : outcome === "cancelled"
            ? "cancelled"
            : outcome === "blocked"
              ? "blocked"
              : "done"
      return {
        ...state,
        outcome,
        phase,
        interrupt: outcome === "interrupt" && interrupt?.kind !== "action" ? interrupt : null,
        messageId: str(d.message_id) || state.messageId,
        tools: phase === "running" || phase === "waiting" ? state.tools : state.tools.map((t) => (t.running ? { ...t, running: false } : t)),
      }
    }
    case "RUN_ERROR":
      return {
        ...state,
        phase: "failed",
        interrupt: null,
        error: { code: str(d.code, "agent_error"), message: str(d.message, "The agent ran into a problem.") },
        tools: state.tools.map((t) => (t.running ? { ...t, running: false, ok: false } : t)),
      }
    default:
      return state
  }
}

/** The run is over (nothing more will happen without a new message). */
export function isFinished(state: AgentRunState): boolean {
  return state.phase === "done" || state.phase === "failed" || state.phase === "cancelled" || state.phase === "blocked"
}

const STEP_LEVEL: Partial<Record<AgentStepOut["kind"], AgentLog["level"]>> = { check: "check", error: "warning", info: "info" }

/** A stored run (GET /ai/agent/runs) as the activity panel shows it after a reload. */
export function runToState(run: AgentRunOut): AgentRunState {
  const tools: AgentToolCall[] = []
  const logs: AgentLog[] = []
  let thinking = ""
  for (const step of run.steps ?? []) {
    const detail = step.detail ?? {}
    if (step.kind === "action" || step.kind === "data") {
      tools.push({
        id: `${run.id}-${step.seq}`,
        name: step.name,
        kind: step.kind === "action" ? ((detail.kind as AgentToolCall["kind"]) ?? "app") : "data",
        label: step.label,
        args: detail.args === undefined ? "" : JSON.stringify(detail.args),
        stepId: typeof detail.step_id === "string" ? detail.step_id : undefined,
        ok: step.ok ?? undefined,
        result: detail.result === undefined ? undefined : typeof detail.result === "string" ? detail.result : JSON.stringify(detail.result),
        durationMs: step.duration_ms ?? undefined,
        running: false,
      })
    } else if (step.kind === "thinking") {
      thinking += `${step.label}\n`
    } else if (STEP_LEVEL[step.kind]) {
      logs.push({ level: STEP_LEVEL[step.kind] as AgentLog["level"], text: step.label })
    } else if (step.kind === "approval" || step.kind === "question") {
      logs.push({ level: "info", text: step.label })
    }
  }
  const phase: AgentPhase =
    run.status === "success"
      ? "done"
      : run.status === "running"
        ? "running"
        : run.status === "waiting"
          ? "waiting"
          : (run.status as AgentPhase)
  return {
    ...initialAgentRun,
    runId: run.id,
    threadId: run.chat_id,
    phase,
    thinking,
    plan: run.plan,
    tools,
    logs,
    cost: run.cost,
    outcome: run.status === "success" ? "success" : run.status === "cancelled" ? "cancelled" : run.status === "blocked" ? "blocked" : null,
    error: run.status === "failed" ? { code: run.error_code ?? "agent_error", message: "This run failed." } : null,
    interrupt: run.status === "waiting" && run.interrupt && run.interrupt.kind !== "action" ? run.interrupt : null,
    messageId: run.message_id ?? null,
  }
}
