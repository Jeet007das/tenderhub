import { useEffect, useRef, useState } from "react"
import { TimerReset } from "lucide-react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useAuth } from "@/lib/auth"
import { lastActivity, markActivity } from "@/lib/idle"

/** How long before the sign-out the warning appears. */
export const IDLE_WARNING_MS = 2 * 60_000
const CHECK_EVERY_MS = 1_000
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const
/** Mouse moves and scrolls fire constantly: count at most one every few seconds. */
const MOVE_EVENTS = ["pointermove", "scroll"] as const
const MOVE_EVERY_MS = 5_000

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Signs the user out after the server's idle limit (every tab agrees on the last activity), with a warning first. */
export function IdleSignOut() {
  const { idleTimeoutMs, logout } = useAuth()
  const [left, setLeft] = useState<number | null>(null)
  const signingOut = useRef(false)

  useEffect(() => {
    if (!idleTimeoutMs) return
    signingOut.current = false
    let lastMove = 0
    const onActivity = () => markActivity()
    const onMove = () => {
      const at = Date.now()
      if (at - lastMove < MOVE_EVERY_MS) return
      lastMove = at
      markActivity(at)
    }
    const check = () => {
      if (signingOut.current) return
      const remaining = idleTimeoutMs - (Date.now() - lastActivity())
      if (remaining <= 0) {
        signingOut.current = true
        setLeft(null)
        void logout("idle")
        return
      }
      setLeft(remaining <= IDLE_WARNING_MS ? remaining : null)
    }
    const opts = { capture: true, passive: true } as const
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, onActivity, opts))
    MOVE_EVENTS.forEach((e) => window.addEventListener(e, onMove, opts))
    document.addEventListener("visibilitychange", check)
    const timer = window.setInterval(check, CHECK_EVERY_MS)
    check()
    return () => {
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, onActivity, opts))
      MOVE_EVENTS.forEach((e) => window.removeEventListener(e, onMove, opts))
      document.removeEventListener("visibilitychange", check)
      window.clearInterval(timer)
    }
  }, [idleTimeoutMs, logout])

  const minutes = Math.round((idleTimeoutMs ?? 0) / 60_000)
  return (
    <AlertDialog open={left !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <TimerReset className="size-5 text-primary" aria-hidden /> Are you still there?
          </AlertDialogTitle>
          <AlertDialogDescription>
            You haven't used TenderHub for almost {minutes} minutes. For your security you'll be signed out in{" "}
            <span className="font-semibold tabular-nums text-foreground" aria-live="polite">
              {clock(left ?? 0)}
            </span>
            . Unsaved changes may be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            onClick={() => {
              signingOut.current = true
              setLeft(null)
              void logout()
            }}
          >
            Sign out now
          </AlertDialogCancel>
          <AlertDialogAction
            autoFocus
            onClick={() => {
              markActivity(Date.now(), true)
              setLeft(null)
            }}
          >
            Stay signed in
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
