import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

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

afterEach(() => {
  vi.unstubAllGlobals()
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
