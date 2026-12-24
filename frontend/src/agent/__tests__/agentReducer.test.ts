import { describe, expect, it } from "vitest"

import type { AgentRunOut } from "@/lib/types"

import { agentReducer, initialAgentRun, isFinished, runToState, type AgentRunState } from "../agentReducer"

const fold = (events: [string, unknown][], from: AgentRunState = initialAgentRun) =>
  events.reduce((s, [type, data]) => agentReducer(s, type, data), from)

const PLAN = {
  summary: "Create a draft tender",
  steps: [
    { id: "s1", action: "navigate", label: "Open New tender", reason: "The wizard lives there", risk: "low", status: "done" },
    {
      id: "s2",
      action: "fill_form",
      label: "Fill 2 fields",
      reason: "From your message",
      risk: "low",
      status: "running",
      values: [{ field: "title", label: "Title", value: "Road works", source: "you" }],
    },
  ],
}

describe("agentReducer", () => {
  it("folds a run: start, phases, thinking, plan, tools, logs, answer", () => {
    const s = fold([
      ["RUN_STARTED", { run_id: "r1", thread_id: "c1", message_id: "m1", ticket: "t", ticket_expires_in: 900, resumed: false }],
      ["STEP_STARTED", { step_name: "guard", label: "Checking the request" }],
      ["CUSTOM", { name: "log", value: { level: "check", text: "No communication actions" } }],
      ["STEP_FINISHED", { step_name: "guard", label: "Request is safe", status: "ok" }],
      ["REASONING_MESSAGE_CONTENT", { delta: "The user wants ", source: "model" }],
      ["REASONING_MESSAGE_CONTENT", { delta: "a new tender.", source: "model" }],
      ["STATE_SNAPSHOT", { plan: PLAN, cost: { usd: 0.0012, input_tokens: 900, output_tokens: 120, models: ["gpt-4o-mini"] } }],
      ["TOOL_CALL_START", { tool_call_id: "c1", tool_call_name: "navigate", kind: "app", step_id: "s1", label: "Open New tender" }],
      ["TOOL_CALL_ARGS", { tool_call_id: "c1", delta: '{"route_id":' }],
      ["TOOL_CALL_ARGS", { tool_call_id: "c1", delta: '"manage.tenders.new"}' }],
      ["TOOL_CALL_END", { tool_call_id: "c1" }],
      ["TOOL_CALL_RESULT", { tool_call_id: "c1", ok: true, content: "Opened /manage/tenders/new", duration_ms: 420 }],
    ])
    expect(s.runId).toBe("r1")
    expect(s.threadId).toBe("c1")
    expect(s.ticket).toBe("t")
    expect(s.phase).toBe("running")
    expect(s.phases).toEqual([{ name: "guard", label: "Request is safe", status: "ok" }])
    expect(s.thinking).toBe("The user wants a new tender.")
    expect(s.plan?.steps).toHaveLength(2)
    expect(s.cost?.usd).toBe(0.0012)
    expect(s.tools).toEqual([
      expect.objectContaining({ id: "c1", kind: "app", args: '{"route_id":"manage.tenders.new"}', ok: true, durationMs: 420, running: false, stepId: "s1" }),
    ])
    expect(s.logs).toEqual([{ level: "check", text: "No communication actions", stepId: undefined }])
  })

  it("keeps running across an action interrupt and waits on an approval", () => {
    const started = fold([["RUN_STARTED", { run_id: "r1", message_id: "m1" }]])
    const action = agentReducer(started, "RUN_FINISHED", {
      run_id: "r1",
      outcome: "interrupt",
      message_id: "m1",
      interrupt: { kind: "action", id: "i1", name: "read_view", args: {}, step_id: "s1" },
    })
    expect(action.phase).toBe("running")
    expect(action.interrupt).toBeNull()
    expect(isFinished(action)).toBe(false)

    const approval = agentReducer(action, "RUN_FINISHED", {
      run_id: "r1",
      outcome: "interrupt",
      message_id: "m1",
      interrupt: { kind: "approval", id: "i2", step_id: "s3", title: "Publish the tender?", summary: "Bidders will see it", risk: "high" },
    })
    expect(approval.phase).toBe("waiting")
    expect(approval.interrupt).toMatchObject({ kind: "approval", id: "i2" })
    expect(isFinished(approval)).toBe(false)

    const resumed = agentReducer(approval, "RUN_STARTED", { run_id: "r1", message_id: "m1", resumed: true })
    expect(resumed.phase).toBe("running")
    expect(resumed.interrupt).toBeNull()
  })

  it("ends on success, cancel, block and error", () => {
    const base = fold([
      ["RUN_STARTED", { run_id: "r1" }],
      ["TOOL_CALL_START", { tool_call_id: "c1", tool_call_name: "x", kind: "data", label: "x" }],
    ])
    expect(agentReducer(base, "RUN_FINISHED", { outcome: "success" })).toMatchObject({ phase: "done", outcome: "success" })
    expect(agentReducer(base, "RUN_FINISHED", { outcome: "success" }).tools[0].running).toBe(false)
    expect(agentReducer(base, "RUN_FINISHED", { outcome: "cancelled" }).phase).toBe("cancelled")
    expect(agentReducer(base, "RUN_FINISHED", { outcome: "blocked" }).phase).toBe("blocked")
    const failed = agentReducer(base, "RUN_ERROR", { code: "budget", message: "Over budget" })
    expect(failed).toMatchObject({ phase: "failed", error: { code: "budget", message: "Over budget" } })
    expect(failed.tools[0]).toMatchObject({ running: false, ok: false })
    expect(isFinished(failed)).toBe(true)
  })

  it("ignores unknown events and tool events for unknown calls", () => {
    expect(agentReducer(initialAgentRun, "SOMETHING_NEW", {})).toBe(initialAgentRun)
    const s = agentReducer(initialAgentRun, "TOOL_CALL_RESULT", { tool_call_id: "nope", ok: true })
    expect(s.tools).toEqual([])
  })

  it("turns a stored run into the activity state", () => {
    const run: AgentRunOut = {
      id: "r9",
      chat_id: "c1",
      user_id: "u1",
      user_email: "a@b.test",
      session_id: "s1",
      tab_id: "t1",
      message: "watch it",
      status: "success",
      plan: null,
      answer: "Done",
      cost: { usd: 0.01, input_tokens: 10, output_tokens: 5, models: ["m"] },
      models: { planner: "m" },
      error_code: null,
      started_at: "2026-12-01T00:00:00Z",
      finished_at: "2026-12-01T00:00:05Z",
      steps: [
        { seq: 1, kind: "thinking", name: "plan", label: "Plan the steps", detail: {}, ok: null, duration_ms: null, at: "" },
        { seq: 2, kind: "check", name: "guard", label: "Allowed", detail: {}, ok: true, duration_ms: null, at: "" },
        { seq: 3, kind: "action", name: "press", label: "Add to watchlist", detail: { kind: "app", args: { action_id: "tender.watch" }, result: "ok" }, ok: true, duration_ms: 300, at: "" },
      ],
    }
    const s = runToState(run)
    expect(s).toMatchObject({ runId: "r9", phase: "done", outcome: "success", thinking: "Plan the steps\n" })
    expect(s.logs).toEqual([{ level: "check", text: "Allowed" }])
    expect(s.tools[0]).toMatchObject({ name: "press", kind: "app", args: '{"action_id":"tender.watch"}', result: "ok", durationMs: 300 })
  })
})
