// The agent's HTTP side: status, the quiet bot check (ALTCHA proof-of-work solved in the background), and
// runs over SSE (start, resume after an interrupt, cancel). Event names are AG-UI types (docs/UI_AGENT_CONTRACT.md).
import { solveChallenge } from "altcha-lib/v1"

import { ApiError, http, streamSse, type SseEvent } from "@/lib/api"
import type { AgentChallenge, AgentResumeIn, AgentRunIn, AgentRunOut, AgentSessionOut, AgentStatus } from "@/lib/types"

import { tabId } from "./tab"

export const agentKeys = {
  status: (tab: string) => ["ai", "agent", "status", tab] as const,
  runs: (chatId: string) => ["ai", "agent", "runs", chatId] as const,
}

export function fetchAgentStatus(tab = tabId()): Promise<AgentStatus> {
  return http.get<AgentStatus>("/ai/agent/status", { tab_id: tab })
}

/** base64(JSON) of the solved challenge, the format ALTCHA servers verify. */
export function encodeProof(challenge: AgentChallenge, number: number): string {
  const payload = { algorithm: challenge.algorithm, challenge: challenge.challenge, number, salt: challenge.salt, signature: challenge.signature }
  return btoa(JSON.stringify(payload))
}

async function solveAndVerify(tab: string): Promise<AgentSessionOut> {
  const challenge = await http.get<AgentChallenge>("/ai/agent/challenge")
  const { promise } = solveChallenge(challenge.challenge, challenge.salt, challenge.algorithm, challenge.maxnumber ?? 1_000_000)
  const solution = await promise
  if (!solution) throw new ApiError(403, "agent_challenge_failed", "The browser check didn't finish. Try again.")
  return http.post<AgentSessionOut>("/ai/agent/sessions", { tab_id: tab, proof: encodeProof(challenge, solution.number) })
}

let verifying: Promise<boolean> | null = null
let verifiedTab: string | null = null

/** Where this tab's bot check stands, for the "Verifying…" state in the chat header. */
export type VerifyState = "idle" | "verifying" | "verified" | "failed"
let verifyState: VerifyState = "idle"
const verifyListeners = new Set<() => void>()

function setVerifyState(next: VerifyState) {
  if (next === verifyState) return
  verifyState = next
  verifyListeners.forEach((l) => l())
}

export const getVerifyState = (): VerifyState => verifyState
export function subscribeVerify(listener: () => void): () => void {
  verifyListeners.add(listener)
  return () => verifyListeners.delete(listener)
}

/** Make sure this tab passed the bot check. Single-flight; `force` repeats it after the server asked again. */
export function ensureAgentSession(opts: { force?: boolean; known?: boolean } = {}): Promise<boolean> {
  const tab = tabId()
  if (opts.force) verifiedTab = null
  else if (opts.known || verifiedTab === tab) {
    verifiedTab = tab
    setVerifyState("verified")
    return Promise.resolve(true)
  }
  if (!verifying) {
    setVerifyState("verifying")
    verifying = solveAndVerify(tab)
      .then(() => {
        verifiedTab = tab
        setVerifyState("verified")
        return true
      })
      .catch((e: unknown) => {
        setVerifyState("failed")
        throw e
      })
      .finally(() => {
        verifying = null
      })
  }
  return verifying
}

/** Tests only. */
export function resetAgentSession(): void {
  verifying = null
  verifiedTab = null
  verifyState = "idle"
}

export function startRun(body: AgentRunIn, onEvent: (e: SseEvent) => void, signal?: AbortSignal): Promise<void> {
  return streamSse("/ai/agent/runs", body, onEvent, signal)
}

export function resumeRun(runId: string, body: AgentResumeIn, onEvent: (e: SseEvent) => void, signal?: AbortSignal): Promise<void> {
  return streamSse(`/ai/agent/runs/${runId}/resume`, body, onEvent, signal)
}

export function cancelRun(runId: string): Promise<{ status: string }> {
  return http.post<{ status: string }>(`/ai/agent/runs/${runId}/cancel`, { tab_id: tabId() })
}

export function listRuns(chatId: string): Promise<AgentRunOut[]> {
  return http.get<AgentRunOut[]>("/ai/agent/runs", { chat_id: chatId })
}
