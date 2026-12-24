import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { AgentManifest } from "@/lib/types"

import { TENDER_WIZARD_DEPENDS, TENDER_WIZARD_FIELDS } from "../forms"
import { installPageHook, sameValue } from "../pageHook"
import { agentRegistry, type AgentFormHandle } from "../registry"
import { publishLocation, setRunManifest } from "../runtime"

const MANIFEST: AgentManifest = {
  app: "tenderhub",
  routes: [{ id: "manage.tenders.new", path: "/manage/tenders/new", title: "New tender" }],
  forms: [{ id: "tender_wizard", title: "Tender wizard", route_ids: ["manage.tenders.new"], fields: TENDER_WIZARD_FIELDS }],
  actions: [],
}

function fakeForm(initial: Record<string, unknown>, step = "basics") {
  const values = { ...initial }
  const handle: AgentFormHandle = {
    id: "tender_wizard",
    fields: TENDER_WIZARD_FIELDS.map((f) => f.name),
    dependsOn: TENDER_WIZARD_DEPENDS,
    getValues: () => values,
    setValue: (name, value) => {
      values[name] = value
    },
    validate: async () => undefined,
    errors: () => ({}),
    dirty: () => false,
    autosaves: () => false,
    step: () => step,
  }
  return { handle, values }
}

const hook = () => {
  if (!window.__tenderhubAgent) throw new Error("hook not installed")
  return window.__tenderhubAgent
}

let uninstall: () => void = () => undefined

beforeEach(() => {
  agentRegistry.reset()
  setRunManifest(MANIFEST)
  publishLocation({ pathname: "/manage/tenders/new", search: "" })
  // jsdom has no layout: every element counts as visible.
  Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true })
  uninstall = installPageHook()
})

afterEach(() => {
  uninstall()
  document.body.innerHTML = ""
  setRunManifest(null)
})

describe("sameValue", () => {
  const spec = (name: string) => TENDER_WIZARD_FIELDS.find((f) => f.name === name)
  it("compares the way the form stores values", () => {
    expect(sameValue(spec("bid_submission_end"), "2027-01-15T11:30:00.000Z", "2027-01-15T17:00:00+05:30")).toBe(true)
    expect(sameValue(spec("estimated_value"), 24000000, 24000000)).toBe(true)
    expect(sameValue(spec("estimated_value"), null, 24000000)).toBe(false)
    expect(sameValue(spec("tags"), ["roads", "thane"], ["Thane", "Roads"])).toBe(true)
    expect(sameValue(spec("title"), " Road works ", "Road works")).toBe(true)
    expect(sameValue(spec("mse_preference"), undefined, false)).toBe(true)
  })
})

describe("page hook", () => {
  it("is exposed with this tab's id and removed again", () => {
    expect(hook().version).toBe(2)
    expect(typeof hook().tabId()).toBe("string")
    uninstall()
    expect(window.__tenderhubAgent).toBeUndefined()
    uninstall = installPageHook()
  })

  it("groups fields by wizard step and points at the stepper button for other steps", async () => {
    const { handle } = fakeForm({})
    agentRegistry.registerForm(handle)
    document.body.innerHTML = `
      <button data-agent-action="tender.goto_step" data-agent-key="location">Location</button>
      <button data-agent-action="tender.goto_step" data-agent-key="basics">Basics</button>`
    const out = await hook().groups("tender_wizard", { district: "Thane", title: "Road works", state_code: "MH" })
    expect(out.ok).toBe(true)
    const groups = ("groups" in out ? out.groups : undefined) ?? []
    expect(groups.map((g) => [g.step, g.names])).toEqual([
      ["basics", ["title"]],
      ["location", ["state_code", "district"]], // the state before its district
    ])
    expect(groups[0].target).toBeNull()
    expect(document.querySelector(groups[1].target ?? "x")?.textContent).toBe("Location")
  })

  it("tells Playwright what to type and click for each control", async () => {
    const { handle } = fakeForm({ mse_preference: false, title: "" })
    agentRegistry.registerForm(handle)
    document.body.innerHTML = `
      <input data-agent-field="title" data-agent-control="text" />
      <input data-agent-field="bid_submission_end" data-agent-control="datetime" type="datetime-local" />
      <button data-agent-field="state_code" data-agent-control="combobox"></button>
      <div data-agent-field="evaluation_method" data-agent-control="radio"><button data-agent-option="l1"></button></div>
      <button data-agent-field="mse_preference" data-agent-control="switch"></button>`
    const out = await hook().targets("tender_wizard", {
      title: "Road works",
      bid_submission_end: "2027-01-15T17:00:00+05:30",
      state_code: "MH",
      evaluation_method: "l1",
      mse_preference: true,
      district: "Thane",
    })
    const by = Object.fromEntries(out.fields.map((f) => [f.name, f]))
    expect(by.title).toMatchObject({ control: "text", text: "Road works" })
    expect(document.querySelector(by.title.target ?? "x")?.getAttribute("data-agent-field")).toBe("title")
    // The local time the datetime-local input takes (the test runs in the machine's zone).
    const local = new Date("2027-01-15T17:00:00+05:30")
    expect(by.bid_submission_end.text).toBe(
      `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}T${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`,
    )
    expect(by.state_code).toMatchObject({ control: "combobox", pick: ['[role="option"][data-agent-option="MH"]'] })
    expect(document.querySelector(by.evaluation_method.pick?.[0] ?? "x")?.getAttribute("data-agent-option")).toBe("l1")
    expect(by.mse_preference).toMatchObject({ control: "switch", toggle: true })
    expect(by.district.control).toBe("missing") // not on screen
  }, 10_000)

  it("turns Playwright's click on a button into the page's registered action", async () => {
    const handler = vi.fn(async () => ({ ok: true, path: "/manage/tenders/abc/edit" }))
    agentRegistry.registerAction("tender.save_draft", handler)
    const own = vi.fn()
    document.body.innerHTML = `<button data-agent-action="tender.save_draft">Save draft</button>`
    document.querySelector("button")?.addEventListener("click", own)

    const { target } = hook().armPress("tender.save_draft", {})
    expect(target).toBeTruthy()
    ;(document.querySelector(target ?? "x") as HTMLButtonElement).click()
    const result = await hook().pressResult(2000)
    expect(result).toMatchObject({ ok: true, path: "/manage/tenders/abc/edit" })
    expect(handler).toHaveBeenCalledOnce()
    expect(own).not.toHaveBeenCalled() // the button's own handler (same job) didn't run twice

    // Not armed: a person's click is the page's as usual.
    ;(document.querySelector("button") as HTMLButtonElement).click()
    expect(own).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledOnce()
  })

  it("reports no button when the action has none on screen, and settles form values", async () => {
    expect(hook().armPress("tender.publish", {}).target).toBeNull()
    hook().disarm()
    const { handle, values } = fakeForm({ title: "Road works", estimated_value: 1 })
    agentRegistry.registerForm(handle)
    const out = await hook().settle("tender_wizard", { title: "Road works", estimated_value: "2.4 crore x" })
    expect(out.set).toEqual(["title"])
    expect(out.skipped).toEqual({ estimated_value: "couldn't read the value" })
    values.estimated_value = 24000000
    const again = await hook().settle("tender_wizard", { estimated_value: "24000000" })
    expect(again.set).toEqual(["estimated_value"])
    expect(again.mismatched).toEqual([])
  })
})
