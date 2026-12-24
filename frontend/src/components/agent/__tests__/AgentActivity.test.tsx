import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { initialAgentRun, type AgentRunState } from "@/agent/agentReducer"
import { setAgentDetailed } from "@/agent/store"
import { renderWithProviders } from "@/test/utils"

import { AgentActivity } from "../AgentActivity"

const RUN: AgentRunState = {
  ...initialAgentRun,
  runId: "0f8e7d6c5b4a3921",
  phase: "running",
  thinking: "First I open the wizard.\nThen I fill the basics.\nThen I save the draft.",
  phases: [{ name: "guard", label: "Request checked", status: "ok" }],
  plan: {
    summary: "Create a draft tender for road works",
    steps: [
      { id: "s1", action: "navigate", label: "Open New tender", reason: "The wizard is there", risk: "low", status: "done" },
      {
        id: "s2",
        action: "fill_form",
        label: "Fill the basics",
        reason: "Values from your message",
        risk: "low",
        status: "running",
        values: [{ field: "title", label: "Tender title", value: "Resurfacing NH-48", source: "you" }],
      },
      { id: "s3", action: "press", label: "Publish", reason: "You asked to publish", risk: "high", status: "pending" },
    ],
  },
  tools: [
    {
      id: "c1",
      name: "fill_form",
      kind: "app",
      label: "Fill the basics",
      args: '{"form_id":"tender_wizard","values":{"title":"Resurfacing NH-48"}}',
      stepId: "s2",
      ok: true,
      result: "Set 1 field",
      durationMs: 640,
      running: false,
    },
  ],
  logs: [
    { level: "info", text: "Planner chose 3 steps" },
    { level: "check", text: "No email or messaging actions" },
  ],
  cost: { usd: 0.00123, input_tokens: 1520, output_tokens: 210, models: ["gpt-4o-mini"] },
}

beforeEach(() => {
  localStorage.clear()
  setAgentDetailed(false)
})

describe("AgentActivity", () => {
  it("shows the gist in Simple: plan, actions with value sources, checks, cost; no arguments or info logs", () => {
    renderWithProviders(<AgentActivity run={RUN} />)
    expect(screen.getByText("Agent is working…")).toBeInTheDocument()
    expect(screen.getByText("Create a draft tender for road works")).toBeInTheDocument()
    expect(screen.getByText("needs approval")).toBeInTheDocument()
    expect(screen.getAllByText("Fill the basics")).toHaveLength(2) // plan step and action
    expect(screen.getByText("You")).toHaveAttribute("title", "From your message")
    expect(screen.getByText("in page")).toHaveAttribute("title", "Carried out by the page itself")
    expect(screen.getByText("0.6s")).toBeInTheDocument()
    expect(screen.getByText("Set 1 field")).toBeInTheDocument()
    expect(screen.getByText("No email or messaging actions")).toBeInTheDocument()
    expect(screen.queryByText("Planner chose 3 steps")).not.toBeInTheDocument()
    expect(screen.queryByText(/"form_id"/)).not.toBeInTheDocument()
    expect(screen.queryByText("Values from your message")).not.toBeInTheDocument()
    // Only the last two lines of thinking.
    expect(screen.queryByText(/First I open the wizard/)).not.toBeInTheDocument()
    expect(screen.getByText(/Then I save the draft/)).toBeInTheDocument()
    expect(screen.getByText("$0.0012")).toBeInTheDocument()
    expect(screen.getByText("1,520 in · 210 out")).toBeInTheDocument()
    expect(screen.getByText("gpt-4o-mini")).toBeInTheDocument()
    expect(screen.getByText("run 0f8e7d6c")).toBeInTheDocument()
  })

  it("adds arguments, reasons, phases and every log in Detailed, and remembers the choice", async () => {
    const user = userEvent.setup()
    renderWithProviders(<AgentActivity run={RUN} />)
    await user.click(screen.getByRole("button", { name: "Detailed" }))
    expect(localStorage.getItem("th_agent_detail")).toBe("1")
    expect(screen.getByRole("button", { name: "Detailed" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText(/"form_id":"tender_wizard"/)).toBeInTheDocument()
    expect(screen.getByText("Values from your message")).toBeInTheDocument()
    expect(screen.getByText("Resurfacing NH-48")).toBeInTheDocument()
    expect(screen.getByText("Request checked")).toBeInTheDocument()
    expect(screen.getByText("Planner chose 3 steps")).toBeInTheDocument()
    expect(screen.getByText(/First I open the wizard/)).toBeInTheDocument()
    expect(screen.getByText("run 0f8e7d6c5b4a3921")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Simple" }))
    expect(localStorage.getItem("th_agent_detail")).toBeNull()
    expect(screen.queryByText(/"form_id"/)).not.toBeInTheDocument()
  })

  it("is collapsed once the run is over, and opens on click", async () => {
    const user = userEvent.setup()
    renderWithProviders(<AgentActivity run={{ ...RUN, phase: "done", outcome: "success" }} />)
    const header = screen.getByRole("button", { name: /Done · 1 action/ })
    expect(header).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Create a draft tender for road works")).not.toBeInTheDocument()
    await user.click(header)
    expect(screen.getByText("Create a draft tender for road works")).toBeInTheDocument()
  })

  it("asks for approval with the values, and reports the decision", async () => {
    const user = userEvent.setup()
    const onRespond = vi.fn()
    renderWithProviders(
      <AgentActivity
        run={{
          ...RUN,
          phase: "waiting",
          interrupt: {
            kind: "approval",
            id: "i1",
            step_id: "s3",
            title: "Publish this tender?",
            summary: "Bidders will see it at once.",
            risk: "high",
            values: [{ field: "bid_submission_end", label: "Bids close", value: "15 Jan 2027, 5:00 pm", source: "calculated" }],
          },
        }}
        onRespond={onRespond}
      />,
    )
    expect(screen.getByRole("heading", { name: "Waiting for you" })).toBeInTheDocument()
    const card = screen.getByRole("group", { name: "Approval needed" })
    expect(card).toHaveTextContent("Publish this tender?")
    expect(card).toHaveTextContent("15 Jan 2027, 5:00 pm")
    expect(card).toHaveTextContent("Calculated")
    await user.click(screen.getByRole("button", { name: /Approve/ }))
    expect(onRespond).toHaveBeenCalledWith("approve")
    await user.click(screen.getByRole("button", { name: /Reject/ }))
    expect(onRespond).toHaveBeenCalledWith("reject")
  })

  it("shows a question to answer in the composer", () => {
    renderWithProviders(<AgentActivity run={{ ...RUN, phase: "waiting", interrupt: { kind: "question", id: "q1", text: "Which state is the work in?" } }} />)
    expect(screen.getByText("Which state is the work in?")).toBeInTheDocument()
    expect(screen.getByText("Reply below to answer.")).toBeInTheDocument()
  })
})
