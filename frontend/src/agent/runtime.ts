// The executor's link to the router: <AgentBridge/> (inside the app's router) publishes the current location
// and a navigate function here, so app actions move the page through React Router, never with a page reload.
import type { AgentManifest } from "@/lib/types"

export interface AgentLocation {
  pathname: string
  search: string
}

type Listener = (location: AgentLocation) => void

const state: {
  navigate: ((to: string) => void) | null
  location: AgentLocation
  manifest: AgentManifest | null
} = {
  navigate: null,
  location: { pathname: typeof window === "undefined" ? "/" : window.location.pathname, search: "" },
  manifest: null,
}
const listeners = new Set<Listener>()

export function bindNavigator(navigate: ((to: string) => void) | null): void {
  state.navigate = navigate
}

export function publishLocation(location: AgentLocation): void {
  if (location.pathname === state.location.pathname && location.search === state.location.search) return
  state.location = location
  listeners.forEach((l) => l(location))
}

export function currentLocation(): AgentLocation {
  return state.location
}

export function navigateTo(to: string): boolean {
  if (!state.navigate) return false
  state.navigate(to)
  return true
}

export function onLocation(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The manifest sent with the run that is active now; the executor only navigates inside it. */
export function setRunManifest(manifest: AgentManifest | null): void {
  state.manifest = manifest
}

export function runManifest(): AgentManifest | null {
  return state.manifest
}
