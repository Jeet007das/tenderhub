import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { mockApi, sseResponse } from "@/components/wizard/__tests__/mockApi"
import { renderWithProviders } from "@/test/utils"

import { ChatPanel } from "../ChatPanel"

vi.mock("@/lib/auth", async () => {
  const { AUTH } = await import("@/components/wizard/__tests__/mockApi")
  return { useAuth: () => AUTH }
})

afterEach(() => vi.unstubAllGlobals())

const MODELS = [
  { key: "qwen3-14b", label: "Qwen3 14B", provider: "ollama", supports_tools: true, is_default: true },
  { key: "mistral-7b", label: "Mistral 7B", provider: "bedrock", supports_tools: false, is_default: false },
]
const SESSION = { id: "s-1", title: "Closing", model_key: "qwen3-14b", tender_id: null, created_at: "", updated_at: "", message_count: 0 }

describe("ChatPanel", () => {
  it("creates a session on first send and streams the answer with tools and citations", async () => {
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "POST /api/ai/chat/sessions/:id/messages": () =>
        sseResponse([
          ["start", { message_id: "m-1" }],
          ["tool", { name: "search_tenders", status: "started", summary: "" }],
          ["tool", { name: "search_tenders", status: "finished", summary: "3 results" }],
          ["token", { text: "Three tenders **close** " }],
          ["token", { text: "this week." }],
          ["citations", { items: [{ type: "tender", id: "t-9", title: "NH-48 resurfacing", url: null, snippet: "Closes Friday" }] }],
          ["done", { message_id: "m-1", usage: { input_tokens: 1, output_tokens: 2 }, latency_ms: 1200 }],
        ]),
      "POST /api/ai/chat/messages/:id/feedback": { ok: true },
    })
    const created = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<ChatPanel onSessionCreated={created} />)

    expect(screen.getByText("How can I help with tenders today?")).toBeInTheDocument()
    await user.type(screen.getByLabelText("Message the assistant"), "What closes this week?{Enter}")

    expect(await screen.findByText("this week.", { exact: false })).toBeInTheDocument()
    expect(screen.getByText("What closes this week?")).toBeInTheDocument()
    expect(screen.getByText("close").tagName).toBe("STRONG")
    expect(screen.getByText("Searched tenders")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /NH-48 resurfacing/ })).toHaveAttribute("href", "/tenders/t-9")
    expect(created).toHaveBeenCalledWith(SESSION)

    const createCall = api.calls.find((c) => c.method === "POST" && c.path === "/api/ai/chat/sessions")
    expect(createCall?.body).toMatchObject({ title: "What closes this week?", model_key: "qwen3-14b" })
    const msgCall = api.calls.find((c) => c.path === "/api/ai/chat/sessions/s-1/messages")
    expect(msgCall?.body).toEqual({ content: "What closes this week?", model_key: "qwen3-14b" })

    await user.click(screen.getByRole("button", { name: "Helpful" }))
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/ai/chat/messages/m-1/feedback")).toBe(true))
    expect(screen.getByRole("button", { name: "Helpful" })).toHaveAttribute("aria-pressed", "true")
  })

  it("shows a retryable error when the stream reports one", async () => {
    mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions/s-1/messages": [],
      "POST /api/ai/chat/sessions/:id/messages": () => sseResponse([["start", { message_id: "m-2" }], ["error", { code: "llm_unavailable", message: "The model is offline." }]]),
    })
    const user = userEvent.setup()
    renderWithProviders(<ChatPanel sessionId="s-1" />)
    await user.type(await screen.findByLabelText("Message the assistant"), "Hello{Enter}")
    expect(await screen.findByText("The model is offline.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument()
  })

  it("loads an existing conversation", async () => {
    mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions/s-1/messages": [
        { id: "m1", role: "user", content: "Earlier question", citations: [], tool_calls: [], model_key: null, created_at: "", feedback: null },
        { id: "m2", role: "assistant", content: "Earlier answer", citations: [], tool_calls: [], model_key: "qwen3-14b", created_at: "", feedback: -1 },
      ],
    })
    renderWithProviders(<ChatPanel sessionId="s-1" />)
    expect(await screen.findByText("Earlier answer")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Not helpful" })).toHaveAttribute("aria-pressed", "true")
  })
})
