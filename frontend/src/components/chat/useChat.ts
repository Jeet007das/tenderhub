// useChat: one conversation over the SSE endpoint. Loads history when the session changes,
// streams answers into a reducer, supports stop, retry and thumbs feedback.
// With the UI agent on (`agent.active`), messages start agent runs instead (docs/UI_AGENT_CONTRACT.md): the app
// actions a run asks for are carried out in this tab and the run resumes at once; approvals and questions wait
// for the user. The state lives in a per-conversation store (chatStore.ts), so a run that moves the page keeps
// going when the view it started in unmounts.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { isFinished, runToState } from "@/agent/agentReducer"
import { cancelRun, ensureAgentSession, listRuns, resumeRun, startRun } from "@/agent/client"
import { pageState, runAction } from "@/agent/executor"
import { setRunManifest } from "@/agent/runtime"
import { setActiveRun } from "@/agent/store"
import { tabId } from "@/agent/tab"
import { clearTicket, setTicket } from "@/agent/ticket"
import { ApiError, http, streamSse, type SseEvent } from "@/lib/api"
import type { AgentInterrupt, AgentManifest, ChatMessage, ChatSession } from "@/lib/types"

import { sseToAction } from "./chatReducer"
import { attachView, bindSession, chatStoreFor, detachView, releaseIfIdle, trackStream, type ChatStore } from "./chatStore"

const localId = () => `local-${Math.random().toString(36).slice(2, 10)}`

/** Safety stop: a run that keeps asking for app actions is cut off here (the server has its own limit). */
const MAX_ACTION_ROUNDS = 80

export const chatKeys = {
  sessions: ["ai", "sessions"] as const,
  models: ["ai", "models"] as const,
}

export interface ChatAgentOptions {
  /** Messages go to the UI agent. */
  active: boolean
  /** This tab already passed the bot check. */
  verified: boolean
  manifest: () => Promise<AgentManifest>
}

type Stream = (onEvent: (e: SseEvent) => void, signal: AbortSignal) => Promise<void>

const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === "AbortError"

function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "feature_disabled") return "The AI assistant is turned off for your role."
    if (e.code === "agent_disabled") return "The UI agent is turned off for you. Pause it to use the plain assistant."
    if (e.code === "agent_challenge_failed" || e.code === "agent_challenge_required") return "The browser check didn't pass. Try again."
    return e.message
  }
  return "Couldn't reach the assistant. Check your connection and try again."
}

// ---- agent runs (outside React: a run outlives the view that started it) ----

/** The store whose run is active in this tab. One run per tab: a new command stops the previous one. */
let liveStore: ChatStore | null = null

function failRun(store: ChatStore, messageId: string, code: string, message: string) {
  store.dispatch({ type: "agent_event", event: "RUN_ERROR", data: { code, message }, messageId })
  endRun(store)
}

function endRun(store: ChatStore) {
  store.run = null
  if (liveStore === store) {
    liveStore = null
    clearTicket()
    setRunManifest(null)
    setActiveRun(null)
  }
  releaseIfIdle(store)
}

function markActive(store: ChatStore, runId: string | null, phase: "working" | "waiting") {
  liveStore = store
  setActiveRun({ runId, chatId: store.sessionId, phase, stop: () => stopRun(store) })
}

/** Stop the store's agent run, streaming or waiting. False when it has none (a plain answer is stopped instead). */
function stopRun(store: ChatStore): boolean {
  store.abort?.abort()
  store.abort = null
  let active = store.run
  if (!active) {
    const waiting = store.get().messages.find((m) => m.agent?.runId && !isFinished(m.agent))
    if (waiting?.agent?.runId) active = { runId: waiting.agent.runId, messageId: waiting.id }
  }
  if (!active) return false
  if (active.runId) void cancelRun(active.runId).catch(() => undefined)
  store.dispatch({ type: "agent_event", event: "RUN_FINISHED", data: { outcome: "cancelled" }, messageId: active.messageId })
  endRun(store)
  return true
}

/** Stream a run until it ends or waits for the user, carrying out its app actions in between. */
async function pumpRun(store: ChatStore, first: Stream, messageId: string): Promise<void> {
  let next: Stream | null = first
  let rounds = 0
  let currentId = messageId
  store.run = { runId: store.run?.runId ?? null, messageId }
  while (next) {
    const ctrl = new AbortController()
    store.abort = ctrl
    let finished: { outcome?: string; interrupt?: AgentInterrupt } | null = null
    let failed = false
    try {
      await next(({ event, data }) => {
        const d = (data ?? {}) as Record<string, unknown>
        store.dispatch({ type: "agent_event", event, data, messageId: currentId })
        if (typeof d.message_id === "string" && d.message_id && (event === "RUN_STARTED" || event === "RUN_FINISHED")) {
          currentId = d.message_id
        }
        if (event === "RUN_STARTED") {
          const runId = typeof d.run_id === "string" ? d.run_id : null
          store.run = { runId, messageId: currentId }
          if (typeof d.ticket === "string" && d.ticket) {
            setTicket(d.ticket, typeof d.ticket_expires_in === "number" ? d.ticket_expires_in : 0)
          }
          markActive(store, runId, "working")
        } else if (event === "RUN_FINISHED") {
          if (store.run) store.run.messageId = currentId
          finished = { outcome: d.outcome as string | undefined, interrupt: d.interrupt as AgentInterrupt | undefined }
        } else if (event === "RUN_ERROR") {
          failed = true
        }
      }, ctrl.signal)
    } catch (e) {
      if (isAbort(e)) return
      failRun(store, currentId, "network_error", errorText(e))
      return
    } finally {
      if (store.abort === ctrl) store.abort = null
    }
    next = null
    const done = finished as { outcome?: string; interrupt?: AgentInterrupt } | null
    const runId: string | null = store.run?.runId ?? null
    if (failed) {
      endRun(store)
    } else if (!done) {
      failRun(store, currentId, "stream_ended", "The agent stopped before finishing. Try again.")
    } else if (done.outcome === "interrupt" && done.interrupt?.kind === "action" && runId) {
      if (++rounds > MAX_ACTION_ROUNDS) {
        void cancelRun(runId).catch(() => undefined)
        failRun(store, currentId, "too_many_actions", "The agent took too many steps, so it was stopped.")
        return
      }
      const interrupt = done.interrupt
      const result = await runAction(interrupt.name, interrupt.args ?? {})
      if (store.run?.runId !== runId) return // stopped while the action ran
      next = (onEvent, signal) =>
        resumeRun(runId, { tab_id: tabId(), interrupt_id: interrupt.id, kind: "action_result", result }, onEvent, signal)
    } else if (done.outcome === "interrupt" && runId) {
      // Waiting for the user: what they do meanwhile is theirs, not the agent's (the resume brings a new ticket).
      clearTicket()
      markActive(store, runId, "waiting")
    } else {
      endRun(store)
    }
  }
}

/** Fetch a conversation's history into its store (and its agent runs, so their activity shows again). */
function loadHistory(store: ChatStore, sessionId: string): () => void {
  let cancelled = false
  store.setLoad({ loading: true, error: null })
  http
    .get<ChatMessage[]>(`/ai/chat/sessions/${sessionId}/messages`)
    .then((messages) => {
      if (cancelled) return
      store.dispatch({ type: "load", messages: messages ?? [] })
      store.loaded = true
      store.setLoad({ loading: false, error: null })
      if ((messages ?? []).some((m) => m.tool_calls?.some((t) => t.run_id))) {
        listRuns(sessionId)
          .then((runs) => {
            if (!cancelled) store.dispatch({ type: "agent_attach", runs: Object.fromEntries(runs.map((r) => [r.id, runToState(r)])) })
          })
          .catch(() => undefined) // the answers still show, without their activity
      }
    })
    .catch((error) => !cancelled && store.setLoad({ loading: false, error }))
  return () => {
    cancelled = true
  }
}

/** A new agent run in this store, before the server has named it. */
function beginRun(store: ChatStore, messageId: string) {
  if (liveStore && liveStore !== store) stopRun(liveStore)
  store.run = { runId: null, messageId }
  markActive(store, null, "working")
}

/** Resume a waiting run with the user's decision or answer. */
function resumeWaiting(store: ChatStore, runId: string, messageId: string, body: Parameters<typeof resumeRun>[1]) {
  store.run = { runId, messageId }
  markActive(store, runId, "working")
  return pumpRun(store, (onEvent, signal) => resumeRun(runId, body, onEvent, signal), messageId)
}

export function useChat({
  sessionId,
  modelKey,
  createSession,
  onSessionCreated,
  agent,
}: {
  sessionId?: string | null
  modelKey?: string | null
  /** Create a session on first send when there is none yet. */
  createSession?: (firstMessage: string) => Promise<ChatSession>
  /** Told after the session exists, once the hook won't reload it over the live stream. */
  onSessionCreated?: (session: ChatSession) => void
  /** The UI agent: when active, messages start agent runs. */
  agent?: ChatAgentOptions | null
}) {
  const qc = useQueryClient()
  // The session's store; a new chat gets its own, which keeps its identity once its session is created.
  const [shownFor, setShownFor] = useState(sessionId ?? null)
  const [store, setStore] = useState(() => chatStoreFor(sessionId))
  if ((sessionId ?? null) !== shownFor) {
    setShownFor(sessionId ?? null)
    setStore(sessionId && store.sessionId === sessionId ? store : chatStoreFor(sessionId))
  }
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const { loading, error: loadError } = useSyncExternalStore(store.subscribe, store.getLoad, store.getLoad)
  const streaming = state.pendingId !== null

  useEffect(() => {
    attachView(store)
    return () => detachView(store)
  }, [store])

  // Load history for a session this tab doesn't hold yet (a run in progress, or a chat started here, is shown live).
  useEffect(() => {
    if (!sessionId || store.loaded || store.run) return
    return loadHistory(store, sessionId)
  }, [store, sessionId])

  /** The session to post to: the current one, or a new one created from the first message. */
  const ensureSession = useCallback(
    async (content: string): Promise<string> => {
      if (store.sessionId) return store.sessionId
      if (sessionId) return sessionId
      if (!createSession) throw new Error("No chat session")
      const created = await createSession(content)
      bindSession(store, created.id)
      onSessionCreated?.(created)
      return created.id
    },
    [store, sessionId, createSession, onSessionCreated],
  )

  const sendToAgent = useCallback(
    async (content: string, opts: ChatAgentOptions) => {
      const assistantId = localId()
      store.dispatch({ type: "send", userId: localId(), assistantId, content, modelKey: modelKey ?? null, agent: true })
      beginRun(store, assistantId)
      const stopped = () => store.run?.messageId !== assistantId // Stop was pressed while we got ready
      try {
        const chatId = await ensureSession(content)
        if (stopped()) return
        markActive(store, null, "working") // now with the chat id
        await ensureAgentSession({ known: opts.verified })
        const manifest = await opts.manifest()
        if (stopped()) return
        setRunManifest(manifest)
        const body = () => ({ chat_id: chatId, message: content, tab_id: tabId(), model_key: modelKey ?? null, page: pageState(), app: manifest })
        let retried = false
        const start: Stream = async (onEvent, signal) => {
          try {
            await startRun(body(), onEvent, signal)
          } catch (e) {
            // The server wants the bot check again (expired, or the tab was reset): solve it once more and retry.
            if (retried || !(e instanceof ApiError) || e.code !== "agent_challenge_required") throw e
            retried = true
            await ensureAgentSession({ force: true })
            await startRun(body(), onEvent, signal)
          }
        }
        await pumpRun(store, start, assistantId)
      } catch (e) {
        if (isAbort(e)) return
        if (store.run?.messageId === assistantId) failRun(store, assistantId, "agent_error", errorText(e))
      } finally {
        void qc.invalidateQueries({ queryKey: chatKeys.sessions })
      }
    },
    [store, modelKey, qc, ensureSession],
  )

  /** The agent message waiting for the user (an approval or a question), if any. */
  const waiting = state.messages.find((m) => m.agent?.phase === "waiting" && m.agent.interrupt)
  const question = waiting?.agent?.interrupt?.kind === "question" ? waiting.agent.interrupt.text : null

  const send = useCallback(
    async (raw: string) => {
      const content = raw.trim()
      if (!content || state.pendingId) return
      // The agent asked a question: this message answers it, and the same run continues.
      const pending = waiting?.agent
      if (waiting && pending?.runId && pending.interrupt?.kind === "question") {
        const { id: interruptId } = pending.interrupt
        store.dispatch({ type: "agent_answer", messageId: waiting.id, userId: localId(), content })
        await resumeWaiting(store, pending.runId, waiting.id, { tab_id: tabId(), interrupt_id: interruptId, kind: "answer", text: content })
        return
      }
      // A new message while an approval waits: that run is dropped.
      if (waiting && pending?.runId) stopRun(store)
      if (agent?.active) return sendToAgent(content, agent)

      const assistantId = localId()
      store.dispatch({ type: "send", userId: localId(), assistantId, content, modelKey: modelKey ?? null })
      try {
        const sid = await ensureSession(content)
        const ctrl = new AbortController()
        trackStream(store, ctrl)
        let finished = false
        await streamSse(
          `/ai/chat/sessions/${sid}/messages`,
          { content, model_key: modelKey ?? undefined },
          ({ event, data }) => {
            const action = sseToAction(event, data)
            if (!action) return
            if (action.type === "done" || action.type === "error") finished = true
            store.dispatch(action)
          },
          ctrl.signal,
        )
        if (!finished) store.dispatch({ type: "done" })
      } catch (e) {
        if (isAbort(e)) return
        store.dispatch({ type: "error", message: errorText(e) })
      } finally {
        trackStream(store, null)
        void qc.invalidateQueries({ queryKey: chatKeys.sessions })
      }
    },
    [agent, store, modelKey, qc, state.pendingId, waiting, sendToAgent, ensureSession],
  )

  /** Approve or reject what a waiting agent run asked for. */
  const respond = useCallback(
    async (messageId: string, decision: "approve" | "reject") => {
      const message = store.get().messages.find((m) => m.id === messageId)
      const interrupt = message?.agent?.interrupt
      const runId = message?.agent?.runId
      if (!interrupt || interrupt.kind !== "approval" || !runId) return
      store.dispatch({ type: "agent_resume", messageId, note: decision === "approve" ? "You approved." : "You rejected." })
      await resumeWaiting(store, runId, messageId, { tab_id: tabId(), interrupt_id: interrupt.id, kind: "approval", decision })
    },
    [store],
  )

  const stop = useCallback(() => {
    if (stopRun(store)) return
    store.dispatch({ type: "stop" })
  }, [store])

  const retry = useCallback(() => {
    const lastUser = [...state.messages].reverse().find((m) => m.role === "user")
    if (lastUser) void send(lastUser.content)
  }, [send, state.messages])

  const feedback = useCallback(
    async (messageId: string, rating: 1 | -1) => {
      const current = store.get().messages.find((m) => m.id === messageId)?.feedback ?? null
      if (current === rating) return
      store.dispatch({ type: "feedback", messageId, rating })
      try {
        await http.post(`/ai/chat/messages/${messageId}/feedback`, { rating })
      } catch {
        store.dispatch({ type: "feedback", messageId, rating: current })
      }
    },
    [store],
  )

  return {
    messages: state.messages,
    streaming,
    loading,
    loadError,
    send,
    stop,
    retry,
    feedback,
    respond,
    /** The agent asked this question: the next message answers it. */
    question,
  }
}
