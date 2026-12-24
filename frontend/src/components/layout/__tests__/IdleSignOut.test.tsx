import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { _resetIdleForTests, lastActivity, markActivity, rememberSignOut, takeSignOutReason } from "@/lib/idle"

import { IDLE_WARNING_MS, IdleSignOut } from "../IdleSignOut"

const HOUR = 60 * 60_000
const auth = { value: { idleTimeoutMs: HOUR, logout: vi.fn(async (_reason?: string) => {}) } }
vi.mock("@/lib/auth", () => ({ useAuth: () => auth.value }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] })
  vi.setSystemTime(new Date("2026-12-24T10:00:00+05:30"))
  _resetIdleForTests(Date.now())
  auth.value = { idleTimeoutMs: HOUR, logout: vi.fn(async (_reason?: string) => {}) }
})

afterEach(() => {
  vi.useRealTimers()
})

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

describe("IdleSignOut", () => {
  it("warns two minutes before the hour, then signs out as idle", () => {
    render(<IdleSignOut />)
    advance(HOUR - IDLE_WARNING_MS - 1_000)
    expect(screen.queryByText(/still there/i)).toBeNull()
    advance(2_000)
    expect(screen.getByText(/still there/i)).toBeTruthy()
    expect(screen.getByText(/1:59|2:00/)).toBeTruthy()
    advance(IDLE_WARNING_MS)
    expect(auth.value.logout).toHaveBeenCalledWith("idle")
  })

  it("keeps a working user signed in", () => {
    render(<IdleSignOut />)
    for (let i = 0; i < 6; i++) {
      advance(20 * 60_000)
      fireEvent.keyDown(window, { key: "a" })
    }
    expect(screen.queryByText(/still there/i)).toBeNull()
    expect(auth.value.logout).not.toHaveBeenCalled()
  })

  it("stays signed in from the warning", () => {
    render(<IdleSignOut />)
    advance(HOUR - 60_000)
    fireEvent.click(screen.getByRole("button", { name: /stay signed in/i }))
    advance(30 * 60_000)
    expect(screen.queryByText(/still there/i)).toBeNull()
    expect(auth.value.logout).not.toHaveBeenCalled()
  })

  it("counts activity in another tab", () => {
    render(<IdleSignOut />)
    advance(50 * 60_000)
    // Another tab of the app wrote a newer timestamp.
    localStorage.setItem("tenderhub:last-activity", String(Date.now()))
    advance(30 * 60_000)
    expect(auth.value.logout).not.toHaveBeenCalled()
  })

  it("does nothing when the server sets no limit", () => {
    auth.value = { idleTimeoutMs: 0, logout: vi.fn(async (_reason?: string) => {}) }
    render(<IdleSignOut />)
    advance(5 * HOUR)
    expect(auth.value.logout).not.toHaveBeenCalled()
  })
})

describe("idle bookkeeping", () => {
  it("shares the newest activity and explains a sign-out once", () => {
    markActivity(Date.now() + 5_000, true)
    expect(lastActivity()).toBe(Date.now() + 5_000)
    rememberSignOut("idle")
    expect(takeSignOutReason()).toBe("idle")
    expect(takeSignOutReason()).toBeNull()
  })
})
