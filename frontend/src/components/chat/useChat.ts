// useChat: one conversation over the SSE endpoint. Loads history when the session changes,
// streams answers into a reducer, supports stop, retry and thumbs feedback.
import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { ApiError, http, streamSse } from "@/lib/api"
import type { ChatMessage, ChatSession } from "@/lib/types"

import { chatReducer, initialChat, sseToAction } from "./chatReducer"

const localId = () => `local-${Math.random().toString(36).slice(2, 10)}`

export const chatKeys = {
  sessions: ["ai", "sessions"] as const,
  models: ["ai", "models"] as const,
}

export function useChat({
  sessionId,
  modelKey,
  createSession,
  onSessionCreated,
}: {
  sessionId?: string | null
  modelKey?: string | null
  /** Create a session on first send when there is none yet. */
  createSession?: (firstMessage: string) => Promise<ChatSession>
  /** Told after the session exists, once the hook won't reload it over the live stream. */
  onSessionCreated?: (session: ChatSession) => void
}) {
  const qc = useQueryClient()
  const [state, dispatch] = useReducer(chatReducer, initialChat)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<unknown>(null)
  const loadedFor = useRef<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const streaming = state.pendingId !== null

  // Load history when switching sessions, but not for a session we just created mid-stream.
  useEffect(() => {
    if (!sessionId) {
      if (loadedFor.current !== null) {
        abort.current?.abort()
        dispatch({ type: "reset" })
        loadedFor.current = null
      }
      return
    }
    if (loadedFor.current === sessionId) return
    abort.current?.abort()
    loadedFor.current = sessionId
    let cancelled = false
    let settled = false
    setLoading(true)
    setLoadError(null)
    dispatch({ type: "reset" })
    http
      .get<ChatMessage[]>(`/ai/chat/sessions/${sessionId}/messages`)
      .then((messages) => !cancelled && dispatch({ type: "load", messages: messages ?? [] }))
      .catch((e) => !cancelled && setLoadError(e))
      .finally(() => {
        settled = true
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
      // Cleaned up before the history arrived (StrictMode runs effects twice in development, or the session
      // changed): forget it, so the next run loads it again instead of waiting on this cancelled request.
      if (!settled && loadedFor.current === sessionId) loadedFor.current = null
    }
  }, [sessionId])

  useEffect(() => () => abort.current?.abort(), [])

  const send = useCallback(
    async (raw: string) => {
      const content = raw.trim()
      if (!content || state.pendingId) return
      const assistantId = localId()
      dispatch({ type: "send", userId: localId(), assistantId, content, modelKey: modelKey ?? null })
      let sid = sessionId ?? null
      try {
        if (!sid) {
          if (!createSession) throw new Error("No chat session")
          const created = await createSession(content)
          sid = created.id
          loadedFor.current = sid
          onSessionCreated?.(created)
        }
        const ctrl = new AbortController()
        abort.current = ctrl
        let finished = false
        await streamSse(
          `/ai/chat/sessions/${sid}/messages`,
          { content, model_key: modelKey ?? undefined },
          ({ event, data }) => {
            const action = sseToAction(event, data)
            if (!action) return
            if (action.type === "done" || action.type === "error") finished = true
            dispatch(action)
          },
          ctrl.signal,
        )
        if (!finished) dispatch({ type: "done" })
      } catch (e) {
        if ((e as { name?: string } | null)?.name === "AbortError") return
        const message =
          e instanceof ApiError
            ? e.code === "feature_disabled"
              ? "The AI assistant is turned off for your role."
              : e.message
            : "Couldn't reach the assistant. Check your connection and try again."
        dispatch({ type: "error", message })
      } finally {
        abort.current = null
        void qc.invalidateQueries({ queryKey: chatKeys.sessions })
      }
    },
    [createSession, onSessionCreated, modelKey, qc, sessionId, state.pendingId],
  )

  const stop = useCallback(() => {
    abort.current?.abort()
    abort.current = null
    dispatch({ type: "stop" })
  }, [])

  const retry = useCallback(() => {
    const lastUser = [...state.messages].reverse().find((m) => m.role === "user")
    if (lastUser) void send(lastUser.content)
  }, [send, state.messages])

  const feedback = useCallback(
    async (messageId: string, rating: 1 | -1) => {
      const current = state.messages.find((m) => m.id === messageId)?.feedback ?? null
      if (current === rating) return
      dispatch({ type: "feedback", messageId, rating })
      try {
        await http.post(`/ai/chat/messages/${messageId}/feedback`, { rating })
      } catch {
        dispatch({ type: "feedback", messageId, rating: current })
      }
    },
    [state.messages],
  )

  return { messages: state.messages, streaming, loading, loadError, send, stop, retry, feedback }
}
