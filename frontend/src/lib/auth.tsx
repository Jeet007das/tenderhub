import { useQueryClient } from "@tanstack/react-query"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { AUTH_EXPIRED_EVENT, http, refreshSession, tokenStore } from "./api"
import { rememberSignOut, resetActivity, type SignOutReason } from "./idle"
import type { LoginResponse, Me } from "./types"

type Status = "loading" | "authenticated" | "anonymous"

interface AuthContextValue {
  status: Status
  user: Me | null
  login: (email: string, password: string) => Promise<Me>
  /** Store a session returned by login, accept-invite or refresh. */
  setSession: (session: LoginResponse) => void
  /** Sign out; with a reason, the sign-in page explains it ("idle": no activity for too long). */
  logout: (reason?: SignOutReason) => Promise<void>
  /** Sign out after this long without activity (0: never). */
  idleTimeoutMs: number
  reloadUser: () => Promise<void>
  /** True when the user holds every permission (or any, with { any: true }). */
  can: (perms: string | string[], opts?: { any?: boolean }) => boolean
  /** True when the feature is on for this user. Unknown features count as on. */
  feature: (key: string) => boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading")
  const [user, setUser] = useState<Me | null>(null)
  const [idleTimeoutMs, setIdleTimeoutMs] = useState(0)
  const timer = useRef<number | undefined>(undefined)
  const queryClient = useQueryClient()

  const scheduleRefresh = useCallback(() => {
    const schedule = () => {
      window.clearTimeout(timer.current)
      const wait = Math.max(tokenStore.msUntilExpiry() - 60_000, 10_000)
      timer.current = window.setTimeout(async () => {
        const session = await refreshSession()
        if (session) {
          setUser(session.user)
          setIdleTimeoutMs((session.idle_timeout_seconds ?? 0) * 1000)
          schedule()
        } else {
          setUser(null)
          setStatus("anonymous")
        }
      }, wait)
    }
    schedule()
  }, [])

  const setSession = useCallback(
    (session: LoginResponse) => {
      tokenStore.set(session.access_token, session.expires_in)
      setUser(session.user)
      setIdleTimeoutMs((session.idle_timeout_seconds ?? 0) * 1000)
      setStatus("authenticated")
      scheduleRefresh()
    },
    [scheduleRefresh],
  )

  useEffect(() => {
    let cancelled = false
    refreshSession()
      .then((session) => {
        if (cancelled) return
        if (session) setSession(session)
        else setStatus("anonymous")
      })
      .catch(() => !cancelled && setStatus("anonymous"))
    const onExpired = () => {
      tokenStore.set(null)
      setUser(null)
      setStatus("anonymous")
    }
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired)
    return () => {
      cancelled = true
      window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired)
      window.clearTimeout(timer.current)
    }
  }, [setSession])

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await http.post<LoginResponse>("/auth/login", { email, password })
      resetActivity()
      setSession(session)
      return session.user
    },
    [setSession],
  )

  const logout = useCallback(async (reason?: SignOutReason) => {
    if (reason) rememberSignOut(reason)
    try {
      await http.post("/auth/logout")
    } catch {
      // The session is gone either way.
    }
    window.clearTimeout(timer.current)
    tokenStore.set(null)
    setUser(null)
    setStatus("anonymous")
    queryClient.clear()
  }, [queryClient])

  const reloadUser = useCallback(async () => {
    const me = await http.get<Me>("/me")
    setUser(me)
  }, [])

  const value = useMemo<AuthContextValue>(() => {
    const perms = new Set(user?.permissions ?? [])
    return {
      status,
      user,
      login,
      setSession,
      logout,
      idleTimeoutMs,
      reloadUser,
      can: (required, opts) => {
        const list = Array.isArray(required) ? required : [required]
        return opts?.any ? list.some((p) => perms.has(p)) : list.every((p) => perms.has(p))
      },
      feature: (key) => user?.features?.[key] ?? true,
    }
  }, [status, user, login, setSession, logout, idleTimeoutMs, reloadUser])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>")
  return ctx
}
