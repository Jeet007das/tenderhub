import { fireEvent, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import type { UiChartType, UiResource, UiSpec } from "@/lib/types"
import { UI_MIME } from "@/lib/types"
import { renderWithProviders } from "@/test/utils"

import { chatReducer, initialChat, isUiResource, sseToAction, type ChatAction } from "../chatReducer"
import { ChatUi } from "../ChatUi"
import { formatValue, SERIES_COLORS } from "../uiFormat"

const resource = (spec: UiSpec, slug = "x"): UiResource => ({
  uri: `ui://tenderhub/${spec.kind}/${slug}`,
  mimeType: UI_MIME,
  name: spec.title,
  text: `${spec.title}: described`,
  spec,
})

const chart = (type: UiChartType, extra: Partial<UiSpec> = {}): UiResource =>
  resource(
    {
      version: 1,
      kind: "chart",
      type,
      title: `Tenders ${type}`,
      x: { key: "state", label: "State" },
      series: [
        { key: "count", label: "Tenders", unit: "count" },
        { key: "active", label: "Open now", unit: "count" },
      ],
      rows: [
        { state: "Maharashtra", count: 1200, active: 300 },
        { state: "Karnataka", count: 800, active: 120 },
      ],
      unit: "count",
      ...extra,
    } as UiSpec,
    type,
  )

describe("MCP-UI resources in the chat", () => {
  it("accepts only TenderHub's own resources", () => {
    expect(isUiResource(chart("bar"))).toBe(true)
    expect(isUiResource({ ...chart("bar"), uri: "ui://other/x" })).toBe(false)
    expect(isUiResource({ ...chart("bar"), mimeType: "text/html" })).toBe(false)
    expect(isUiResource({ uri: "ui://tenderhub/x", mimeType: UI_MIME, spec: { kind: "video" } })).toBe(false)
    expect(sseToAction("ui", { item: { uri: "https://x" } })).toBeNull()
  })

  it("adds charts from the stream, from agent runs and from history, once each", () => {
    const send: ChatAction = { type: "send", userId: "u", assistantId: "local-a", content: "chart", modelKey: null }
    const item = chart("bar")
    let s = chatReducer(chatReducer(initialChat, send), sseToAction("ui", { item })!)
    s = chatReducer(s, sseToAction("ui", { item })!)
    expect(s.messages[1].ui).toEqual([item])

    const agent = chatReducer(chatReducer(initialChat, { ...send, agent: true }), {
      type: "agent_event",
      event: "CUSTOM",
      data: { name: "ui", value: { item: chart("line") } },
    })
    expect(agent.messages[1].ui?.[0].spec).toMatchObject({ type: "line" })

    const loaded = chatReducer(initialChat, {
      type: "load",
      messages: [
        {
          id: "m",
          role: "assistant",
          content: "Here it is.",
          citations: [],
          tool_calls: [],
          model_key: null,
          created_at: "2026-12-24T00:00:00Z",
          feedback: null,
          ui: [item, { bad: true } as unknown as UiResource],
        },
      ],
    })
    expect(loaded.messages[0].ui).toEqual([item])
  })

  it.each<UiChartType>([
    "bar",
    "hbar",
    "stacked_bar",
    "line",
    "area",
    "stacked_area",
    "pie",
    "donut",
    "scatter",
    "radar",
    "radial",
    "funnel",
    "treemap",
    "composed",
  ])("draws a %s chart with its title and a table view", (type) => {
    renderWithProviders(<ChatUi items={[chart(type)]} compact />)
    expect(screen.getByText(`Tenders ${type}`)).toBeInTheDocument()
    expect(screen.getByRole("img", { name: `Tenders ${type}: described` })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Show as table" }))
    expect(screen.getByRole("columnheader", { name: "Open now" })).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "1,200" })).toBeInTheDocument()
  })

  it("shows tables, stat tiles and a link inside the app", () => {
    const table = resource({
      version: 1,
      kind: "table",
      title: "Top buyers",
      columns: [
        { key: "name", label: "Buyer" },
        { key: "value", label: "Value", unit: "inr" },
      ],
      rows: [{ name: "PWD", value: 24000000 }],
      link: "/analytics",
    })
    const stats = resource({
      version: 1,
      kind: "stats",
      title: "Totals",
      items: [{ label: "Open", value: 836, unit: "count", hint: "today" }],
    })
    renderWithProviders(<ChatUi items={[table, stats]} />)
    expect(screen.getByRole("cell", { name: "₹2.4 Cr" })).toBeInTheDocument()
    expect(screen.getByText("836")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Open in TenderHub/ })).toHaveAttribute("href", "/analytics")
  })

  it("formats values by unit and keeps the validated palette at eight slots", () => {
    expect([formatValue(1234, "count"), formatValue(12.5, "pct"), formatValue(3, "days")]).toEqual(["1,234", "12.5%", "3 days"])
    expect(formatValue(null)).toBe("—")
    expect(SERIES_COLORS).toHaveLength(8)
  })
})
