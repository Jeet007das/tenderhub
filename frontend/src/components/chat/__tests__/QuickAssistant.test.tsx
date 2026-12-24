import { act, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { setActiveRun, setAgentPaused } from "@/agent/store"
import { QuickAssistant } from "@/components/ai/QuickAssistant"
import { mockApi } from "@/components/wizard/__tests__/mockApi"
import { renderWithProviders } from "@/test/utils"

const auth = vi.hoisted(() => ({ chat: true, featureOn: true }))
vi.mock("@/lib/auth", async () => {
  const { AUTH } = await import("@/components/wizard/__tests__/mockApi")
  return {
    useAuth: () => ({ ...AUTH, can: (p: string) => (p === "ai.chat" ? auth.chat : true), feature: (k: string) => (k === "ai_chat" ? auth.featureOn : true) }),
  }
})

const AGENT_STATUS = {
  available: true,
  reason: null,
  session_verified: true,
  budget: { day_usd: 0, day_limit_usd: 5, run_limit_usd: 0.5, max_actions: 25 },
  models: { router: "m", planner: "m", executor: "m" },
  communication: "blocked",
}

afterEach(() => {
  vi.unstubAllGlobals()
  setActiveRun(null)
  setAgentPaused(false)
  auth.chat = true
  auth.featureOn = true
  sessionStorage.clear()
})

describe("QuickAssistant", () => {
  it("opens a compact chat from the floating button", async () => {
    mockApi({ "GET /api/ai/models": [] })
    const user = userEvent.setup()
    renderWithProviders(<QuickAssistant />, { route: "/dashboard" })
    await user.click(screen.getByRole("button", { name: "Ask the AI assistant" }))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(screen.getByText("Ask me anything")).toBeInTheDocument()
    expect(screen.getByLabelText("Message the assistant")).toBeInTheDocument()
  })

  it("uses tender prompts on a tender page", async () => {
    mockApi({ "GET /api/ai/models": [] })
    const user = userEvent.setup()
    renderWithProviders(<QuickAssistant />, { route: "/tenders/0b6f3a52-7d1e-4f0e-9c55-1f1f2b7c9a10" })
    await user.click(screen.getByRole("button", { name: "Ask the AI assistant" }))
    expect(await screen.findByText("Ask about this tender")).toBeInTheDocument()
    expect(screen.getByText(/Summarise this tender/)).toBeInTheDocument()
  })

  it("shows the agent switch to users who may use the agent, and pauses it", async () => {
    mockApi({ "GET /api/ai/models": [], "GET /api/ai/agent/status": AGENT_STATUS })
    const user = userEvent.setup()
    renderWithProviders(<QuickAssistant />, { route: "/dashboard" })
    await user.click(screen.getByRole("button", { name: "Ask the AI assistant" }))
    const toggle = await screen.findByRole("switch", { name: /UI agent on/ })
    expect(toggle).toHaveTextContent("Agent on")
    expect(screen.getByPlaceholderText("Ask, or tell the agent what to do…")).toBeInTheDocument()
    await user.click(toggle)
    expect(screen.getByRole("switch", { name: /UI agent paused/ })).toHaveTextContent("Paused")
    expect(sessionStorage.getItem("th_agent_paused")).toBe("1")
    expect(screen.getByPlaceholderText(/Ask about tenders/)).toBeInTheDocument()
  })

  it("hides the agent switch when the agent isn't available", async () => {
    mockApi({ "GET /api/ai/models": [], "GET /api/ai/agent/status": { ...AGENT_STATUS, available: false, reason: "permission" } })
    const user = userEvent.setup()
    renderWithProviders(<QuickAssistant />, { route: "/dashboard" })
    await user.click(screen.getByRole("button", { name: "Ask the AI assistant" }))
    expect(await screen.findByLabelText("Message the assistant")).toBeInTheDocument()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
  })

  it("opens the chat an agent run works in, once", async () => {
    mockApi({
      "GET /api/ai/models": [],
      "GET /api/ai/agent/status": AGENT_STATUS,
      "GET /api/ai/chat/sessions/:id/messages": [],
    })
    renderWithProviders(<QuickAssistant />, { route: "/tenders" })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    act(() => setActiveRun({ runId: "r1", chatId: "chat-7", phase: "working", stop: () => {} }))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(JSON.parse(sessionStorage.getItem("th_quick_chat") ?? "{}")).toEqual({ sessionId: "chat-7", tenderId: null })
  })

  it("is hidden without ai.chat, with the feature off, and on the assistant page", () => {
    auth.chat = false
    const a = renderWithProviders(<QuickAssistant />, { route: "/dashboard" })
    expect(screen.queryByRole("button", { name: "Ask the AI assistant" })).not.toBeInTheDocument()
    a.unmount()
    auth.chat = true
    auth.featureOn = false
    const b = renderWithProviders(<QuickAssistant />, { route: "/dashboard" })
    expect(screen.queryByRole("button", { name: "Ask the AI assistant" })).not.toBeInTheDocument()
    b.unmount()
    auth.featureOn = true
    renderWithProviders(<QuickAssistant />, { route: "/assistant" })
    expect(screen.queryByRole("button", { name: "Ask the AI assistant" })).not.toBeInTheDocument()
  })
})
