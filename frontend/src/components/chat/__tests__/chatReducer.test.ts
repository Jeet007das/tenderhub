import { describe, expect, it } from "vitest"

import { chatReducer, initialChat, sseToAction, type ChatAction, type ChatState } from "../chatReducer"

const run = (actions: ChatAction[], state: ChatState = initialChat) => actions.reduce(chatReducer, state)
const send: ChatAction = { type: "send", userId: "u1", assistantId: "local-a", content: "Hi", modelKey: "qwen3-14b", at: "2026-01-01T00:00:00Z" }

describe("chatReducer", () => {
  it("streams tokens, tools and citations into the pending answer", () => {
    const s = run([
      send,
      { type: "start", messageId: "m-1" },
      { type: "tool", name: "search_tenders", status: "started", summary: "" },
      { type: "token", text: "Three " },
      { type: "tool", name: "search_tenders", status: "finished", summary: "12 results", duration_ms: 420 },
      { type: "token", text: "tenders close." },
      { type: "citations", items: [{ type: "tender", id: "t-9", title: "Road", url: null, snippet: "" }] },
    ])
    const answer = s.messages[1]
    expect(s.pendingId).toBe("m-1")
    expect(answer).toMatchObject({ id: "m-1", role: "assistant", content: "Three tenders close.", status: "streaming" })
    expect(answer.tool_calls).toEqual([{ name: "search_tenders", status: "finished", summary: "12 results", duration_ms: 420 }])
    expect(answer.citations).toHaveLength(1)

    const done = chatReducer(s, { type: "done", messageId: "m-1", latency_ms: 900 })
    expect(done.pendingId).toBeNull()
    expect(done.messages[1]).toMatchObject({ status: "done", latency_ms: 900 })
  })

  it("marks errors and stops on the pending message only", () => {
    const err = run([send, { type: "token", text: "Par" }, { type: "error", message: "Model unavailable" }])
    expect(err.messages[1]).toMatchObject({ status: "error", error: "Model unavailable", content: "Par" })
    expect(err.pendingId).toBeNull()
    // Later tokens (a stream that kept going) don't touch a finished message.
    expect(chatReducer(err, { type: "token", text: "x" })).toBe(err)

    const stopped = run([send, { type: "stop" }])
    expect(stopped.messages[1].status).toBe("stopped")
  })

  it("closes tools still running when the answer finishes", () => {
    const s = run([send, { type: "tool", name: "get_tender", status: "started", summary: "" }, { type: "done" }])
    expect(s.messages[1].tool_calls[0].status).toBe("finished")
  })

  it("loads history and records feedback", () => {
    const s = run([
      {
        type: "load",
        messages: [{ id: "m1", role: "assistant", content: "Hello", citations: [], tool_calls: [], model_key: null, created_at: "", feedback: null }],
      },
      { type: "feedback", messageId: "m1", rating: 1 },
    ])
    expect(s.messages[0]).toMatchObject({ status: "done", feedback: 1 })
  })
})

describe("sseToAction", () => {
  it("maps contract events and ignores unknown ones", () => {
    expect(sseToAction("start", { message_id: "m" })).toEqual({ type: "start", messageId: "m" })
    expect(sseToAction("token", { text: "a" })).toEqual({ type: "token", text: "a" })
    expect(sseToAction("error", { code: "x", message: "Nope" })).toEqual({ type: "error", message: "Nope" })
    expect(sseToAction("done", { message_id: "m", usage: {}, latency_ms: 5 })).toEqual({ type: "done", messageId: "m", latency_ms: 5 })
    expect(sseToAction("ping", {})).toBeNull()
  })
})

describe("loading stored messages", () => {
  const base = { citations: [], tool_calls: [], model_key: "qwen3-14b", created_at: "2026-12-22T10:00:00Z", feedback: null }
  it("keeps failed and cut-off answers visible as errors after a reload", () => {
    const state = chatReducer(initialChat, {
      type: "load",
      messages: [
        { ...base, id: "u1", role: "user", content: "hello", status: "ok" },
        { ...base, id: "a1", role: "assistant", content: "", status: "interrupted" },
        { ...base, id: "a2", role: "assistant", content: "partial", status: "error" },
        { ...base, id: "a3", role: "assistant", content: "", status: "ok" },
        { ...base, id: "a4", role: "assistant", content: "Hi! How can I help?", status: "ok" },
      ],
    })
    expect(state.messages.map((m) => m.status)).toEqual(["done", "error", "error", "error", "done"])
    expect(state.messages[1].error).toMatch(/interrupted/)
  })
})
