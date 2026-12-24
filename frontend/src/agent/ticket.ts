// The run ticket: while a run is active in this tab, every API call carries it as X-Agent-Run, so TenderHub's
// audit log records the change as made "via UI agent (run …)". It is never logged or stored.
let current: string | null = null
let expiresAt = 0

export const AGENT_RUN_HEADER = "X-Agent-Run"

export function setTicket(ticket: string | null, expiresInSeconds = 0): void {
  current = ticket
  expiresAt = ticket && expiresInSeconds > 0 ? Date.now() + expiresInSeconds * 1000 : 0
}

export function clearTicket(): void {
  current = null
  expiresAt = 0
}

/** The active ticket, or null when there is none or it has expired. */
export function activeTicket(): string | null {
  if (!current) return null
  if (expiresAt && Date.now() > expiresAt) {
    clearTicket()
    return null
  }
  return current
}
