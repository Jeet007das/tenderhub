// Chat state as a pure reducer over the SSE events (start, tool, token, citations, done, error),
// so streaming behaviour is easy to test without a network. UI-agent runs fold their AG-UI events into the
// assistant message's `agent` state (src/agent/agentReducer.ts).
import { agentReducer, initialAgentRun, isFinished, type AgentRunState } from "@/agent/agentReducer"
import type { ChatMessage, Citation, ToolCall, UiResource } from "@/lib/types"
import { UI_MIME } from "@/lib/types"

export type MessageStatus = "streaming" | "done" | "error" | "stopped"

export interface UiMessage extends Omit<ChatMessage, "status"> {
  status: MessageStatus
  error?: string
  latency_ms?: number
  /** Set when a UI-agent run answers this message: its plan, actions, checks and pending approval. */
  agent?: AgentRunState
}

export interface ChatState {
  messages: UiMessage[]
  /** Local id of the assistant message being streamed into. */
  pendingId: string | null
}

export type ChatAction =
  | { type: "load"; messages: ChatMessage[] }
  | { type: "reset" }
  | { type: "send"; userId: string; assistantId: string; content: string; modelKey: string | null; at?: string; agent?: boolean }
  | { type: "start"; messageId: string }
  | { type: "tool"; name: string; status: ToolCall["status"]; summary: string; duration_ms?: number }
  | { type: "token"; text: string }
  | { type: "citations"; items: Citation[] }
  /** A chart, table or stat tiles to show with the answer. */
  | { type: "ui"; item: UiResource }
  | { type: "done"; messageId?: string; latency_ms?: number }
  | { type: "error"; message: string }
  | { type: "stop" }
  | { type: "feedback"; messageId: string; rating: number | null }
  /** One AG-UI event of an agent run, for `messageId` (or the message being streamed). */
  | { type: "agent_event"; event: string; data: unknown; messageId?: string }
  /** The user approved, rejected or answered: the run streams into its message again. */
  | { type: "agent_resume"; messageId: string; note?: string }
  /** The user's answer to the agent's question: their bubble, then the run's message moves below it. */
  | { type: "agent_answer"; messageId: string; userId: string; content: string; at?: string }
  /** Stored runs (by run id) attached to loaded messages whose tool_calls name them. */
  | { type: "agent_attach"; runs: Record<string, AgentRunState> }

export const initialChat: ChatState = { messages: [], pendingId: null }

function patchPending(state: ChatState, fn: (m: UiMessage) => UiMessage): ChatState {
  if (!state.pendingId) return state
  return { ...state, messages: state.messages.map((m) => (m.id === state.pendingId ? fn(m) : m)) }
}

/** A stored message as the UI shows it: failed or cut-off answers keep their error state after a reload. */
function loaded(m: ChatMessage): UiMessage {
  const base = { ...m, citations: m.citations ?? [], tool_calls: m.tool_calls ?? [], ui: (m.ui ?? []).filter(isUiResource) }
  if (m.role === "assistant" && m.status === "error")
    return { ...base, status: "error", error: "The assistant couldn't answer this one." }
  if (m.role === "assistant" && (m.status === "interrupted" || !m.content.trim()))
    return { ...base, status: "error", error: "This answer was interrupted before it finished." }
  return { ...base, status: "done" }
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "load":
      return { messages: action.messages.map(loaded), pendingId: null }
    case "reset":
      return initialChat
    case "send": {
      const at = action.at ?? new Date().toISOString()
      const user: UiMessage = {
        id: action.userId,
        role: "user",
        content: action.content,
        citations: [],
        tool_calls: [],
        model_key: null,
        created_at: at,
        feedback: null,
        status: "done",
      }
      const assistant: UiMessage = {
        id: action.assistantId,
        role: "assistant",
        content: "",
        citations: [],
        tool_calls: [],
        model_key: action.modelKey,
        created_at: at,
        feedback: null,
        status: "streaming",
        ...(action.agent ? { agent: initialAgentRun } : {}),
      }
      return { messages: [...state.messages, user, assistant], pendingId: action.assistantId }
    }
    case "start": {
      const next = patchPending(state, (m) => ({ ...m, id: action.messageId }))
      return { ...next, pendingId: state.pendingId ? action.messageId : null }
    }
    case "tool":
      return patchPending(state, (m) => {
        const i = m.tool_calls.findIndex((t) => t.name === action.name && t.status === "started")
        const call: ToolCall = { name: action.name, status: action.status, summary: action.summary, duration_ms: action.duration_ms }
        if (i >= 0 && action.status !== "started") {
          const tool_calls = [...m.tool_calls]
          tool_calls[i] = { ...tool_calls[i], ...call, summary: action.summary || tool_calls[i].summary }
          return { ...m, tool_calls }
        }
        return { ...m, tool_calls: [...m.tool_calls, call] }
      })
    case "token":
      return patchPending(state, (m) => ({ ...m, content: m.content + action.text }))
    case "ui":
      return patchPending(state, (m) => addUi(m, action.item))
    case "citations":
      return patchPending(state, (m) => ({ ...m, citations: action.items ?? [] }))
    case "done": {
      const next = patchPending(state, (m) => ({
        ...m,
        id: action.messageId ?? m.id,
        status: "done",
        latency_ms: action.latency_ms,
        // Tools still marked running when the answer finishes did finish.
        tool_calls: m.tool_calls.map((t) => (t.status === "started" ? { ...t, status: "finished" } : t)),
      }))
      return { ...next, pendingId: null }
    }
    case "error": {
      const next = patchPending(state, (m) => ({ ...m, status: "error", error: action.message }))
      return { ...next, pendingId: null }
    }
    case "stop": {
      const next = patchPending(state, (m) => ({ ...m, status: "stopped" }))
      return { ...next, pendingId: null }
    }
    case "feedback":
      return { ...state, messages: state.messages.map((m) => (m.id === action.messageId ? { ...m, feedback: action.rating } : m)) }
    case "agent_event":
      return agentEvent(state, action)
    case "agent_resume": {
      const messages = state.messages.map((m) => {
        if (m.id !== action.messageId || !m.agent) return m
        const logs = action.note ? [...m.agent.logs, { level: "info" as const, text: action.note }] : m.agent.logs
        return { ...m, status: "streaming" as const, error: undefined, agent: { ...m.agent, phase: "running" as const, interrupt: null, logs } }
      })
      return { messages, pendingId: action.messageId }
    }
    case "agent_answer": {
      const target = state.messages.find((m) => m.id === action.messageId)
      if (!target?.agent) return state
      const at = action.at ?? new Date().toISOString()
      const user: UiMessage = {
        id: action.userId,
        role: "user",
        content: action.content,
        citations: [],
        tool_calls: [],
        model_key: null,
        created_at: at,
        feedback: null,
        status: "done",
      }
      const moved: UiMessage = {
        ...target,
        status: "streaming",
        agent: { ...target.agent, phase: "running", interrupt: null, logs: [...target.agent.logs, { level: "info", text: "You answered." }] },
      }
      return { messages: [...state.messages.filter((m) => m.id !== action.messageId), user, moved], pendingId: action.messageId }
    }
    case "agent_attach":
      return {
        ...state,
        messages: state.messages.map((m) => {
          const runId = m.tool_calls.find((t) => t.run_id)?.run_id
          const run = runId ? action.runs[runId] : undefined
          return run ? { ...m, agent: run } : m
        }),
      }
  }
}

function agentEvent(state: ChatState, action: Extract<ChatAction, { type: "agent_event" }>): ChatState {
  const id = action.messageId ?? state.pendingId
  const target = state.messages.find((m) => m.id === id)
  if (!target) return state
  const agent = agentReducer(target.agent ?? initialAgentRun, action.event, action.data)
  const d = (action.data ?? {}) as Record<string, unknown>
  let next: UiMessage = { ...target, agent }
  if (action.event === "TEXT_MESSAGE_CONTENT" && typeof d.delta === "string") next = { ...next, content: next.content + d.delta }
  if (action.event === "CUSTOM" && d.name === "citations") {
    const items = ((d.value ?? {}) as { items?: Citation[] }).items
    next = { ...next, citations: Array.isArray(items) ? items : [] }
  }
  if (action.event === "CUSTOM" && d.name === "ui") {
    const item = ((d.value ?? {}) as { item?: unknown }).item
    if (isUiResource(item)) next = addUi(next, item)
  }
  if ((action.event === "RUN_STARTED" || action.event === "RUN_FINISHED") && typeof d.message_id === "string" && d.message_id) {
    next = { ...next, id: d.message_id }
  }
  let pendingId = state.pendingId === id ? next.id : state.pendingId
  if (action.event === "RUN_ERROR") {
    next = { ...next, status: "error", error: agent.error?.message ?? "The agent ran into a problem." }
    if (pendingId === next.id) pendingId = null
  } else if (action.event === "RUN_FINISHED") {
    if (agent.phase === "waiting" || isFinished(agent)) {
      next = { ...next, status: agent.phase === "cancelled" ? "stopped" : "done" }
      if (pendingId === next.id) pendingId = null
    }
  }
  return { messages: state.messages.map((m) => (m.id === id ? next : m)), pendingId }
}

/** One of TenderHub's own UI resources (anything else is not drawn). */
export function isUiResource(x: unknown): x is UiResource {
  if (!x || typeof x !== "object") return false
  const r = x as Partial<UiResource>
  const kind = (r.spec as { kind?: unknown } | undefined)?.kind
  return (
    typeof r.uri === "string" &&
    r.uri.startsWith("ui://tenderhub/") &&
    r.mimeType === UI_MIME &&
    (kind === "chart" || kind === "table" || kind === "stats")
  )
}

function addUi(m: UiMessage, item: UiResource): UiMessage {
  const ui = m.ui ?? []
  return ui.some((u) => u.uri === item.uri) ? m : { ...m, ui: [...ui, item] }
}

/** Map one SSE event onto a reducer action (null for events we don't act on). */
export function sseToAction(event: string, data: unknown): ChatAction | null {
  const d = (data ?? {}) as Record<string, unknown>
  switch (event) {
    case "start":
      return typeof d.message_id === "string" ? { type: "start", messageId: d.message_id } : null
    case "tool":
      return {
        type: "tool",
        name: String(d.name ?? "tool"),
        status: (d.status as ToolCall["status"]) ?? "started",
        summary: String(d.summary ?? ""),
        duration_ms: typeof d.duration_ms === "number" ? d.duration_ms : undefined,
      }
    case "token":
      return { type: "token", text: typeof data === "string" ? data : String(d.text ?? "") }
    case "citations":
      return { type: "citations", items: Array.isArray(d.items) ? (d.items as Citation[]) : [] }
    case "ui":
      return isUiResource(d.item) ? { type: "ui", item: d.item } : null
    case "done":
      return {
        type: "done",
        messageId: typeof d.message_id === "string" ? d.message_id : undefined,
        latency_ms: typeof d.latency_ms === "number" ? d.latency_ms : undefined,
      }
    case "error":
      return { type: "error", message: String(d.message ?? "The assistant ran into a problem.") }
    default:
      return null
  }
}
