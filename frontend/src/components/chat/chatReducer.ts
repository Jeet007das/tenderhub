// Chat state as a pure reducer over the SSE events (start, tool, token, citations, done, error),
// so streaming behaviour is easy to test without a network.
import type { ChatMessage, Citation, ToolCall } from "@/lib/types"

export type MessageStatus = "streaming" | "done" | "error" | "stopped"

export interface UiMessage extends Omit<ChatMessage, "status"> {
  status: MessageStatus
  error?: string
  latency_ms?: number
}

export interface ChatState {
  messages: UiMessage[]
  /** Local id of the assistant message being streamed into. */
  pendingId: string | null
}

export type ChatAction =
  | { type: "load"; messages: ChatMessage[] }
  | { type: "reset" }
  | { type: "send"; userId: string; assistantId: string; content: string; modelKey: string | null; at?: string }
  | { type: "start"; messageId: string }
  | { type: "tool"; name: string; status: ToolCall["status"]; summary: string; duration_ms?: number }
  | { type: "token"; text: string }
  | { type: "citations"; items: Citation[] }
  | { type: "done"; messageId?: string; latency_ms?: number }
  | { type: "error"; message: string }
  | { type: "stop" }
  | { type: "feedback"; messageId: string; rating: number | null }

export const initialChat: ChatState = { messages: [], pendingId: null }

function patchPending(state: ChatState, fn: (m: UiMessage) => UiMessage): ChatState {
  if (!state.pendingId) return state
  return { ...state, messages: state.messages.map((m) => (m.id === state.pendingId ? fn(m) : m)) }
}

/** A stored message as the UI shows it: failed or cut-off answers keep their error state after a reload. */
function loaded(m: ChatMessage): UiMessage {
  const base = { ...m, citations: m.citations ?? [], tool_calls: m.tool_calls ?? [] }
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
  }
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
