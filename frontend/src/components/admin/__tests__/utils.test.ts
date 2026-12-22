import { describe, expect, it } from "vitest"

import type { MenuItem, Role } from "@/lib/types"

import { toCsv } from "../csv"
import { visibleForRole, orderPayload, toContainers, findContainer } from "../menus"
import { addParam, exampleArgs, parseSchema, pathParams, removeParam, EMPTY_SCHEMA } from "../schema"
import { actionTone, diffCount, diffObjects, feedbackRatio, filterIcons, latencyTone, parseImport } from "../utils"

describe("diffObjects", () => {
  it("classifies added, removed, changed and unchanged keys", () => {
    const rows = diffObjects({ a: 1, b: [1], c: "x" }, { a: 1, b: [2], d: true })
    expect(Object.fromEntries(rows.map((r) => [r.key, r.change]))).toEqual({ a: "same", b: "changed", c: "removed", d: "added" })
  })
  it("handles a missing side", () => {
    expect(diffObjects(null, { x: 1 })).toEqual([{ key: "x", before: undefined, after: 1, change: "added" }])
  })
})

describe("toCsv", () => {
  it("quotes commas, quotes and newlines and neutralises formulas", () => {
    const csv = toCsv([{ a: 'He said "hi", ok', b: "=SUM(A1)", c: null }], [
      { header: "A", value: (r) => r.a },
      { header: "B", value: (r) => r.b },
      { header: "C", value: (r) => r.c },
    ])
    expect(csv).toBe('A,B,C\r\n"He said ""hi"", ok",\'=SUM(A1),')
  })
})

describe("filterIcons", () => {
  it("returns popular icons first with no query, and matches otherwise", () => {
    expect(filterIcons("")[0]).toBe("layout-dashboard")
    const hits = filterIcons("shield")
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((n) => n.includes("shield"))).toBe(true)
    expect(filterIcons("", 5)).toHaveLength(5)
  })
})

describe("permission draft diff", () => {
  it("counts additions and removals", () => {
    const role = { permissions: ["a", "b"] } as Role
    expect(diffCount(role, undefined)).toBe(0)
    expect(diffCount(role, new Set(["a", "c"]))).toBe(2)
  })
})

describe("tool import + schema helpers", () => {
  it("accepts an array or {tools}", () => {
    expect(parseImport('[{"name":"x"}]')).toHaveLength(1)
    expect(parseImport('{"tools":[{"name":"x"},{"name":"y"}]}')).toHaveLength(2)
    expect(() => parseImport('{"nope":1}')).toThrow(/array of tools/)
  })
  it("validates schemas", () => {
    expect(parseSchema("{").error).toMatch(/Invalid JSON/)
    expect(parseSchema('{"type":"string"}').error).toMatch(/"object"/)
    expect(parseSchema('{"type":"object","properties":{},"required":["x"]}').error).toMatch(/unknown properties: x/)
    expect(parseSchema('{"type":"object","properties":{"q":{"type":"string"}}}').error).toBeNull()
  })
  it("adds and removes parameters", () => {
    const s = addParam(EMPTY_SCHEMA, { name: "state", type: "string", description: "State code", required: true })
    expect(s.properties.state).toEqual({ type: "string", description: "State code" })
    expect(s.required).toEqual(["state"])
    expect(removeParam(s, "state")).toEqual({ type: "object", properties: {}, required: [] })
  })
  it("extracts path params and example args", () => {
    expect(pathParams("/tenders/{tender_id}/bids/{bid}")).toEqual(["tender_id", "bid"])
    expect(exampleArgs({ properties: { a: { type: "integer" }, b: { type: "string", enum: ["x", "y"] }, c: { type: "boolean" } } })).toEqual({
      a: 0,
      b: "x",
      c: false,
    })
  })
})

describe("small formatters", () => {
  it("feedbackRatio", () => {
    expect(feedbackRatio({ up: 0, down: 0 })).toBeNull()
    expect(feedbackRatio({ up: 3, down: 1 })).toBe(0.75)
  })
  it("latencyTone", () => {
    expect([latencyTone(null), latencyTone(20), latencyTone(200), latencyTone(900)]).toEqual(["neutral", "success", "warning", "danger"])
  })
  it("actionTone colours verbs", () => {
    expect(actionTone("user.invite")).toMatch(/success/)
    expect(actionTone("role.delete")).toMatch(/destructive/)
    expect(actionTone("menu.update")).toBe("bg-muted/60")
  })
})

const item = (over: Partial<MenuItem>): MenuItem => ({
  key: "k",
  label: "L",
  icon: "circle",
  path: "/",
  group: "overview",
  sort_order: 10,
  permission: null,
  feature: null,
  is_visible: true,
  role_keys: [],
  is_lockout_protected: false,
  ...over,
})

describe("menu helpers", () => {
  const viewer = { key: "viewer", permissions: ["tender.view"] }
  it("applies visibility, permission, feature and role rules", () => {
    expect(visibleForRole(item({}), viewer, [])).toBe(true)
    expect(visibleForRole(item({ is_visible: false }), viewer, [])).toBe(false)
    expect(visibleForRole(item({ permission: "admin.users.view" }), viewer, [])).toBe(false)
    expect(visibleForRole(item({ role_keys: ["bidder"] }), viewer, [])).toBe(false)
    const off = { key: "ai_chat", enabled: false, role_keys: [] } as never
    expect(visibleForRole(item({ feature: "ai_chat" }), viewer, [off])).toBe(false)
  })
  it("always shows lockout-protected menus to super admins", () => {
    expect(visibleForRole(item({ key: "admin_menus", is_visible: false }), { key: "super_admin", permissions: [] }, [])).toBe(true)
  })
  it("builds ordered containers and the order payload", () => {
    const data = {
      groups: [
        { key: "a", label: "A" },
        { key: "b", label: "B" },
      ],
      items: [item({ key: "x", group: "a", sort_order: 20 }), item({ key: "y", group: "a", sort_order: 10 })],
    }
    const c = toContainers(data)
    expect(c).toEqual({ a: ["y", "x"], b: [] })
    expect(findContainer(c, "x")).toBe("a")
    expect(findContainer(c, "group:b")).toBe("b")
    expect(orderPayload(c)).toEqual([
      { key: "y", group: "a", sort_order: 10 },
      { key: "x", group: "a", sort_order: 20 },
    ])
  })
})
