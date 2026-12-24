// Chat state kept outside React, one store per conversation. A UI-agent run moves the page, which can unmount
// the view it started in (the assistant page) or close the quick window; the run keeps streaming into its store,
// and whichever view opens that conversation next shows it live. Plain chats behave as before: the store goes,
// and its stream stops, when no view uses it.
import { chatReducer, initialChat, type ChatAction, type ChatState } from "./chatReducer"

export interface LoadState {
  loading: boolean
  error: unknown
}

const IDLE: LoadState = { loading: false, error: null }

export interface ChatStore {
  /** The session id, or null while this is a new chat that has no session yet. */
  sessionId: string | null
  /** History was loaded (or the conversation started here), so a new view doesn't fetch it again. */
  loaded: boolean
  get(): ChatState
  dispatch(action: ChatAction): void
  /** History loading for this conversation. */
  getLoad(): LoadState
  setLoad(next: LoadState): void
  subscribe(listener: () => void): () => void
  /** The plain answer or agent stream in flight. */
  abort: AbortController | null
  /** The agent run streaming or waiting for the user: its id (once known) and its message's id. */
  run: { runId: string | null; messageId: string } | null
  views: number
}

const stores = new Map<string, ChatStore>()

function createStore(sessionId: string | null): ChatStore {
  let state = initialChat
  // A session's history is fetched before anything shows; a new chat has none to fetch.
  let load: LoadState = sessionId ? { loading: true, error: null } : IDLE
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((l) => l())
  return {
    sessionId,
    loaded: false,
    get: () => state,
    dispatch(action) {
      const next = chatReducer(state, action)
      if (next === state) return
      state = next
      emit()
    },
    getLoad: () => load,
    setLoad(next) {
      if (next.loading === load.loading && next.error === load.error) return
      load = next
      emit()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    abort: null,
    run: null,
    views: 0,
  }
}

/** The store of a session (shared), or a fresh one for a new chat. */
export function chatStoreFor(sessionId: string | null | undefined): ChatStore {
  if (!sessionId) return createStore(null)
  let store = stores.get(sessionId)
  if (!store) {
    store = createStore(sessionId)
    stores.set(sessionId, store)
  }
  return store
}

/** A new chat got its session: later views of that session find this store. */
export function bindSession(store: ChatStore, sessionId: string): void {
  store.sessionId = sessionId
  store.loaded = true
  stores.set(sessionId, store)
}

export function attachView(store: ChatStore): void {
  store.views += 1
  if (store.sessionId) stores.set(store.sessionId, store)
}

/**
 * A view let go. With no view left and no agent run, the store and its stream go. Checked after the commit, so a
 * view that remounts at once (StrictMode, or a route change that keeps the chat) keeps its stream.
 */
export function detachView(store: ChatStore): void {
  store.views = Math.max(0, store.views - 1)
  queueMicrotask(() => {
    if (store.views > 0 || store.run) return
    store.abort?.abort()
    store.abort = null
    if (store.sessionId && stores.get(store.sessionId) === store) stores.delete(store.sessionId)
  })
}

/** The stream in flight (null when it ended). */
export function trackStream(store: ChatStore, ctrl: AbortController | null): void {
  store.abort = ctrl
}

/** A run ended with no view open: drop the store now that nothing keeps it. */
export function releaseIfIdle(store: ChatStore): void {
  if (store.views > 0 || store.run) return
  if (store.sessionId && stores.get(store.sessionId) === store) stores.delete(store.sessionId)
}

/** Tests only. */
export function resetChatStores(): void {
  stores.clear()
}
