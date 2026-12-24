// Whether this chat talks to the UI agent: only for users with ai.ui_agent and the ui_agent feature, when the
// server says the agent is available, and while it isn't paused. Optionally starts the quiet bot check early so
// the first command doesn't wait for it.
import { useCallback, useEffect, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"

import { useAuth } from "@/lib/auth"
import type { AgentManifest, AgentStatus } from "@/lib/types"

import { buildManifest } from "./catalog"
import { agentKeys, ensureAgentSession, fetchAgentStatus, getVerifyState, subscribeVerify } from "./client"
import { useAgentPaused } from "./store"
import { tabId } from "./tab"

export interface AgentMode {
  /** The agent can be used by this user now (paused or not). */
  available: boolean
  /** Messages go to the agent (available and not paused). */
  active: boolean
  paused: boolean
  verified: boolean
  verifying: boolean
  status: AgentStatus | undefined
  manifest: () => Promise<AgentManifest>
}

export function useAgentMode({ warmUp = false }: { warmUp?: boolean } = {}): AgentMode {
  const { can, feature } = useAuth()
  const allowed = can("ai.ui_agent") && feature("ui_agent")
  const tab = tabId()
  const status = useQuery({
    queryKey: agentKeys.status(tab),
    queryFn: () => fetchAgentStatus(tab),
    enabled: allowed,
    retry: false,
    staleTime: 60_000,
  })
  const paused = useAgentPaused()
  const available = allowed && status.data?.available === true
  const verify = useSyncExternalStore(subscribeVerify, getVerifyState, getVerifyState)
  const serverVerified = status.data?.session_verified === true

  useEffect(() => {
    if (!warmUp || !available || paused || serverVerified || verify !== "idle") return
    ensureAgentSession().catch(() => undefined) // a failed check is tried again when the first command is sent
  }, [warmUp, available, paused, serverVerified, verify])

  const manifest = useCallback(() => buildManifest({ can, feature }), [can, feature])
  return {
    available,
    active: available && !paused,
    paused,
    verified: serverVerified || verify === "verified",
    verifying: verify === "verifying",
    status: status.data,
    manifest,
  }
}
