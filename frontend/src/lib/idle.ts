// Sign out after a period without activity, agreed by every tab of the app: each tab records when the user last
// did something (a bare timestamp in localStorage, nothing else), and each tab signs out once the newest of those
// is too old. A page load counts as activity; so does a step the UI agent takes on the user's behalf.
const ACTIVITY_KEY = "tenderhub:last-activity"
const REASON_KEY = "tenderhub:signed-out-reason"
/** Write the shared timestamp at most this often (activity events fire constantly). */
const WRITE_EVERY_MS = 10_000

export type SignOutReason = "idle"

let last = Date.now()
let lastWrite = 0

function stored(): number {
  try {
    return Number(localStorage.getItem(ACTIVITY_KEY)) || 0
  } catch {
    return 0
  }
}

/** Record activity now (cheap: call it from any input event). */
export function markActivity(at = Date.now(), force = false): void {
  last = Math.max(last, at)
  if (!force && at - lastWrite < WRITE_EVERY_MS) return
  lastWrite = at
  try {
    localStorage.setItem(ACTIVITY_KEY, String(last))
  } catch {
    // Storage blocked: this tab still tracks its own activity.
  }
}

/** The newest activity seen by this tab or any other. */
export function lastActivity(): number {
  return Math.max(last, stored())
}

/** A new sign-in starts the clock again in every tab. */
export function resetActivity(at = Date.now()): void {
  last = at
  markActivity(at, true)
}

/** Remember why this tab was signed out, for the sign-in page to explain. */
export function rememberSignOut(reason: SignOutReason): void {
  try {
    sessionStorage.setItem(REASON_KEY, reason)
  } catch {
    // Nothing to explain then.
  }
}

/** Read (once) why this tab was signed out. */
export function takeSignOutReason(): SignOutReason | null {
  try {
    const reason = sessionStorage.getItem(REASON_KEY)
    sessionStorage.removeItem(REASON_KEY)
    return reason === "idle" ? reason : null
  } catch {
    return null
  }
}

/** Test hook: forget everything. */
export function _resetIdleForTests(at = Date.now()): void {
  last = at
  lastWrite = 0
  try {
    localStorage.removeItem(ACTIVITY_KEY)
    sessionStorage.removeItem(REASON_KEY)
  } catch {
    // ignore
  }
}
