// Small shared state for the agent outside React: the run active in this tab (for the page banner's Stop)
// and the Pause switch (paused: messages go to the plain chat and the page never moves).
import { useSyncExternalStore } from "react"

type Listener = () => void

function createStore<T>(initial: T) {
  let value = initial
  const listeners = new Set<Listener>()
  return {
    get: () => value,
    set: (next: T) => {
      if (Object.is(next, value)) return
      value = next
      listeners.forEach((l) => l())
    },
    subscribe: (l: Listener) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
}

export interface ActiveRun {
  runId: string | null
  /** The chat the run answers in (null until its session exists). */
  chatId: string | null
  /** Phase shown in the banner. */
  phase: "working" | "waiting"
  stop: () => void
}

const activeRun = createStore<ActiveRun | null>(null)

export const setActiveRun = (run: ActiveRun | null) => activeRun.set(run)
export const getActiveRun = () => activeRun.get()
export function useActiveRun(): ActiveRun | null {
  return useSyncExternalStore(activeRun.subscribe, activeRun.get, activeRun.get)
}

const PAUSE_KEY = "th_agent_paused"

function readPaused(): boolean {
  try {
    return sessionStorage.getItem(PAUSE_KEY) === "1"
  } catch {
    return false
  }
}

const paused = createStore<boolean>(readPaused())

export function setAgentPaused(value: boolean): void {
  try {
    if (value) sessionStorage.setItem(PAUSE_KEY, "1")
    else sessionStorage.removeItem(PAUSE_KEY)
  } catch {
    /* storage unavailable: keep it in memory */
  }
  paused.set(value)
}

export function useAgentPaused(): boolean {
  return useSyncExternalStore(paused.subscribe, paused.get, paused.get)
}

const DETAIL_KEY = "th_agent_detail"

function readDetail(): boolean {
  try {
    return localStorage.getItem(DETAIL_KEY) === "1"
  } catch {
    return false
  }
}

const detailed = createStore<boolean>(readDetail())

export function setAgentDetailed(value: boolean): void {
  try {
    if (value) localStorage.setItem(DETAIL_KEY, "1")
    else localStorage.removeItem(DETAIL_KEY)
  } catch {
    /* storage unavailable */
  }
  detailed.set(value)
}

export function useAgentDetailed(): boolean {
  return useSyncExternalStore(detailed.subscribe, detailed.get, detailed.get)
}
