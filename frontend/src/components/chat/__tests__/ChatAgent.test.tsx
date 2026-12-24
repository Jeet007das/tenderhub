// The chat's UI-agent path: runs instead of plain answers, app actions carried out in the tab and resumed,
// approvals, questions, Stop, the quiet bot check and the ticket header. The plain path is in ChatPanel.test.tsx.
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createChallenge, verifySolution } from "altcha-lib/v1"
import { useLocation, type RouteObject } from "react-router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { AgentBridge } from "@/agent/AgentBridge"
import { registerRouteTree } from "@/agent/catalog"
import { resetAgentSession } from "@/agent/client"
import { setAgentPaused } from "@/agent/store"
import { AgentBanner } from "@/components/agent/AgentBanner"
import { mockApi, sseResponse, type Call } from "@/components/wizard/__tests__/mockApi"
import { http } from "@/lib/api"
import { renderWithProviders } from "@/test/utils"

import { ChatPanel } from "../ChatPanel"
import { resetChatStores } from "../chatStore"

vi.mock("@/lib/auth", async () => {
  const { AUTH } = await import("@/components/wizard/__tests__/mockApi")
  return { useAuth: () => AUTH }
})

const el = <div />
const ROUTES: RouteObject[] = [
  {
    path: "/",
    element: el,
    children: [
      { index: true, element: el, handle: { crumb: "Dashboard" } },
      { path: "tenders", element: el, handle: { crumb: "Explore tenders", guard: { perm: "tender.read" } } },
    ],
  },
]

const MODELS = [{ key: "gpt-4o-mini", label: "GPT-4o mini", provider: "openai", supports_tools: true, is_default: true }]
const SESSION = { id: "s-1", title: "Show MH tenders", model_key: "gpt-4o-mini", tender_id: null, created_at: "", updated_at: "", message_count: 0 }
const STATUS = {
  available: true,
  reason: null,
  session_verified: true,
  budget: { day_usd: 0, day_limit_usd: 5, run_limit_usd: 0.5, max_actions: 25 },
  models: { router: "gpt-4o-mini", planner: "gpt-4o-mini", executor: "gpt-4o-mini" },
  communication: "blocked",
}

const started = (extra: Record<string, unknown> = {}) =>
  ["RUN_STARTED", { run_id: "r1", thread_id: "s-1", message_id: "m-1", ticket: "tkt-1", ticket_expires_in: 900, resumed: false, ...extra }] as [string, unknown]
const answer = (text: string): [string, unknown][] => [
  ["TEXT_MESSAGE_START", { message_id: "m-1" }],
  ["TEXT_MESSAGE_CONTENT", { message_id: "m-1", delta: text }],
  ["TEXT_MESSAGE_END", { message_id: "m-1" }],
  ["STATE_SNAPSHOT", { plan: null, cost: { usd: 0.0021, input_tokens: 1800, output_tokens: 90, models: ["gpt-4o-mini"] } }],
  ["RUN_FINISHED", { run_id: "r1", outcome: "success", message_id: "m-1" }],
]

function Where() {
  const loc = useLocation()
  return <p data-testid="where">{loc.pathname + loc.search}</p>
}

function renderChat() {
  return renderWithProviders(
    <>
      <AgentBanner />
      <ChatPanel />
      <AgentBridge />
      <Where />
    </>,
  )
}

const send = async (text: string) => {
  const user = userEvent.setup()
  await user.type(await screen.findByPlaceholderText("Ask, or tell the agent what to do…"), `${text}{Enter}`)
  return user
}

const ticketOf = (init: RequestInit | undefined) => new Headers(init?.headers).get("X-Agent-Run")
const calls = (api: { calls: Call[] }, path: string) => api.calls.filter((c) => c.method === "POST" && c.path === path)

beforeEach(() => {
  registerRouteTree(ROUTES)
  resetAgentSession()
  resetChatStores()
  setAgentPaused(false)
  sessionStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe("ChatPanel with the UI agent", () => {
  it("starts a run, carries out its app action in the tab, resumes, and shows the answer and activity", async () => {
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "GET /api/ai/agent/status": STATUS,
      "POST /api/ai/agent/runs": () =>
        sseResponse([
          started(),
          ["STEP_STARTED", { step_name: "plan", label: "Planning" }],
          ["TOOL_CALL_START", { tool_call_id: "c1", tool_call_name: "navigate", kind: "app", step_id: "s1", label: "Open Explore tenders" }],
          ["TOOL_CALL_ARGS", { tool_call_id: "c1", delta: '{"route_id":"tenders"}' }],
          ["TOOL_CALL_END", { tool_call_id: "c1" }],
          [
            "RUN_FINISHED",
            {
              run_id: "r1",
              outcome: "interrupt",
              message_id: "m-1",
              interrupt: { kind: "action", id: "i1", name: "navigate", args: { route_id: "tenders", query: { states: ["MH"] } }, step_id: "s1" },
            },
          ],
        ]),
      "POST /api/ai/agent/runs/:id/resume": () =>
        sseResponse([
          started({ resumed: true }),
          ["TOOL_CALL_RESULT", { tool_call_id: "c1", ok: true, content: "Opened Explore tenders", duration_ms: 310 }],
          ...answer("Showing tenders in Maharashtra."),
        ]),
    })
    renderChat()
    await send("Show tenders in Maharashtra")

    expect(await screen.findByText("Showing tenders in Maharashtra.")).toBeInTheDocument()
    expect(screen.getByTestId("where")).toHaveTextContent("/tenders?states=MH")

    const [run] = calls(api, "/api/ai/agent/runs")
    expect(run.body).toMatchObject({ chat_id: "s-1", message: "Show tenders in Maharashtra", tab_id: expect.any(String), page: { path: "/" } })
    const app = (run.body as { app: { routes: { id: string }[] } }).app
    expect(app.routes.map((r) => r.id)).toEqual(["home", "tenders"])
    expect(calls(api, "/api/ai/chat/sessions/s-1/messages")).toHaveLength(0)

    const [resume] = calls(api, "/api/ai/agent/runs/r1/resume")
    expect(resume.body).toMatchObject({
      interrupt_id: "i1",
      kind: "action_result",
      result: { ok: true, path: "/tenders?states=MH", route_id: "tenders", page: { path: "/tenders?states=MH", route_id: "tenders" } },
    })
    // The resume carried the run's ticket, so the audit log can attribute changes to the agent.
    const resumeInit = api.fn.mock.calls.find(([url]) => String(url).endsWith("/runs/r1/resume"))?.[1]
    expect(ticketOf(resumeInit)).toBe("tkt-1")

    expect(screen.getByRole("button", { name: /Done · 1 action/ })).toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument() // the banner is gone once the run ends
    // Calls after the run carry no ticket.
    await http.get("/ai/chat/sessions")
    const later = api.fn.mock.calls.filter(([url]) => String(url).endsWith("/ai/chat/sessions")).at(-1)?.[1]
    expect(later).toBeDefined()
    expect(ticketOf(later)).toBeNull()
  })

  it("waits for an approval, then resumes with the decision", async () => {
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "GET /api/ai/agent/status": STATUS,
      "POST /api/ai/agent/runs": () =>
        sseResponse([
          started(),
          [
            "RUN_FINISHED",
            {
              run_id: "r1",
              outcome: "interrupt",
              message_id: "m-1",
              interrupt: { kind: "approval", id: "i2", step_id: "s2", title: "Turn off the Watchlist feature?", summary: "Everyone loses it at once.", risk: "high" },
            },
          ],
        ]),
      "POST /api/ai/agent/runs/:id/resume": () => sseResponse([started({ resumed: true }), ...answer("Watchlist is off.")]),
    })
    renderChat()
    const user = await send("Turn off watchlist")

    expect(await screen.findByText("Turn off the Watchlist feature?")).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Agent is waiting for you in the chat")
    expect(calls(api, "/api/ai/agent/runs/r1/resume")).toHaveLength(0)
    // While it waits, what the user does in the app is not attributed to the agent.
    await http.get("/ai/chat/sessions")
    expect(ticketOf(api.fn.mock.calls.at(-1)?.[1])).toBeNull()

    await user.click(screen.getByRole("button", { name: /Approve/ }))
    expect(await screen.findByText("Watchlist is off.")).toBeInTheDocument()
    expect(calls(api, "/api/ai/agent/runs/r1/resume")[0].body).toMatchObject({ interrupt_id: "i2", kind: "approval", decision: "approve" })
    expect(screen.queryByRole("button", { name: /Approve/ })).not.toBeInTheDocument()
  })

  it("takes the next message as the answer to the agent's question", async () => {
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "GET /api/ai/agent/status": STATUS,
      "POST /api/ai/agent/runs": () =>
        sseResponse([started(), ["RUN_FINISHED", { run_id: "r1", outcome: "interrupt", message_id: "m-1", interrupt: { kind: "question", id: "q1", text: "Which state?" } }]]),
      "POST /api/ai/agent/runs/:id/resume": () => sseResponse([started({ resumed: true }), ...answer("Done for Maharashtra.")]),
    })
    renderChat()
    const user = await send("Create a road tender")

    expect(await screen.findByText("Which state?")).toBeInTheDocument()
    await user.type(screen.getByPlaceholderText("Answer the agent…"), "Maharashtra{Enter}")

    expect(await screen.findByText("Done for Maharashtra.")).toBeInTheDocument()
    expect(calls(api, "/api/ai/agent/runs")).toHaveLength(1)
    expect(calls(api, "/api/ai/agent/runs/r1/resume")[0].body).toMatchObject({ interrupt_id: "q1", kind: "answer", text: "Maharashtra" })
    // The answer shows as the user's message, above the agent's continued reply.
    const log = screen.getByRole("log")
    expect(log.textContent?.indexOf("Maharashtra")).toBeLessThan(log.textContent?.indexOf("Done for Maharashtra.") ?? 0)
  })

  it("stops a run: cancels it on the server and marks the answer stopped", async () => {
    let signal: AbortSignal | undefined
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "GET /api/ai/agent/status": STATUS,
      "POST /api/ai/agent/runs": () => {
        const enc = new TextEncoder()
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(enc.encode(`event: RUN_STARTED\ndata: ${JSON.stringify(started()[1])}\n\n`))
            signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")))
          },
        })
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } })
      },
      "POST /api/ai/agent/runs/:id/cancel": { status: "cancelled" },
    })
    const inner = api.fn
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/ai/agent/runs")) signal = init?.signal ?? undefined
      return inner(input, init)
    })
    renderChat()
    const user = await send("Open my bids")

    expect(await screen.findByText("Agent is working")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Stop generating" }))

    expect(await screen.findByText("Stopped.")).toBeInTheDocument()
    expect(calls(api, "/api/ai/agent/runs/r1/cancel")[0].body).toMatchObject({ tab_id: expect.any(String) })
    expect(screen.queryByText("Agent is working")).not.toBeInTheDocument()
  })

  it("passes the browser check quietly before the first run", async () => {
    const challenge = await createChallenge({ hmacKey: "test-key", maxNumber: 200, number: 37 })
    let proofOk: boolean | null = null
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "GET /api/ai/agent/status": { ...STATUS, session_verified: false },
      "GET /api/ai/agent/challenge": challenge,
      "POST /api/ai/agent/sessions": async (c: Call) => {
        proofOk = await verifySolution((c.body as { proof: string }).proof, "test-key")
        return { session_id: "as-1", tab_id: (c.body as { tab_id: string }).tab_id, verified_at: "", expires_at: "" }
      },
      "POST /api/ai/agent/runs": () => sseResponse([started(), ...answer("Hello.")]),
    })
    renderChat()
    await waitFor(() => expect(calls(api, "/api/ai/agent/sessions")).toHaveLength(1))
    expect(proofOk).toBe(true)

    await send("Hi")
    expect(await screen.findByText("Hello.")).toBeInTheDocument()
    expect(calls(api, "/api/ai/agent/sessions")).toHaveLength(1) // not solved again
  })

  it("shows a stored run's activity again when the chat is reopened", async () => {
    mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/agent/status": STATUS,
      "GET /api/ai/chat/sessions/:id/messages": [
        { id: "u-1", role: "user", content: "Watch the NH-48 tender", citations: [], tool_calls: [], model_key: null, created_at: "", feedback: null, status: "done" },
        {
          id: "m-1",
          role: "assistant",
          content: "You're now watching it.",
          citations: [],
          tool_calls: [{ name: "ui_agent", status: "finished", summary: "1 action", run_id: "r1" }],
          model_key: "gpt-4o-mini",
          created_at: "",
          feedback: null,
          status: "done",
        },
      ],
      "GET /api/ai/agent/runs": (c: Call) =>
        c.query.get("chat_id") === "s-1"
          ? [
              {
                id: "r1",
                chat_id: "s-1",
                user_id: "u1",
                user_email: "officer@buyer.test",
                session_id: "as-1",
                tab_id: "t",
                message: "Watch the NH-48 tender",
                status: "success",
                plan: null,
                answer: "You're now watching it.",
                cost: { usd: 0.003, input_tokens: 900, output_tokens: 40, models: ["gpt-4o-mini"] },
                models: {},
                error_code: null,
                started_at: "",
                finished_at: "",
                steps: [{ seq: 1, kind: "action", name: "press", label: "Add to watchlist", detail: { kind: "app" }, ok: true, duration_ms: 200, at: "" }],
              },
            ]
          : [],
    })
    renderWithProviders(<ChatPanel sessionId="s-1" />)
    expect(await screen.findByText("You're now watching it.")).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: /Done · 1 action/ })).toBeInTheDocument()
    expect(screen.queryByText("Agent worked in the app")).not.toBeInTheDocument() // no duplicate tool chip
  })

  it("uses the plain assistant while the agent is paused", async () => {
    setAgentPaused(true)
    const api = mockApi({
      "GET /api/ai/models": MODELS,
      "GET /api/ai/chat/sessions": [],
      "POST /api/ai/chat/sessions": SESSION,
      "GET /api/ai/agent/status": STATUS,
      "POST /api/ai/chat/sessions/:id/messages": () =>
        sseResponse([
          ["start", { message_id: "m-1" }],
          ["token", { text: "Plain answer." }],
          ["done", { message_id: "m-1" }],
        ]),
    })
    renderWithProviders(<ChatPanel />)
    const user = userEvent.setup()
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/ai/agent/status")).toBe(true))
    await user.type(screen.getByLabelText("Message the assistant"), "Hi{Enter}")
    expect(await screen.findByText("Plain answer.")).toBeInTheDocument()
    expect(calls(api, "/api/ai/agent/runs")).toHaveLength(0)
  })
})
