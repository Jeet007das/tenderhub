import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, apiFailures, http } from "@/lib/api"
import type { AgentManifest } from "@/lib/types"

import { findControl, listControls } from "../controls"
import { normalizeRows, runAction } from "../executor"
import { installPageHook } from "../pageHook"
import { markProblems, readProblems } from "../problems"
import { agentRegistry } from "../registry"
import { bindNavigator, publishLocation, setRunManifest } from "../runtime"

const MANIFEST: AgentManifest = {
  app: "tenderhub",
  routes: [
    {
      id: "calendar",
      path: "/calendar",
      title: "Calendar",
      query: { scope: "watchlist | mine | all", month: "yyyy-MM" },
    },
    { id: "tenders", path: "/tenders", title: "Explore tenders" },
  ],
  forms: [],
  actions: [],
}

let uninstall: () => void = () => undefined

beforeEach(() => {
  agentRegistry.reset()
  setRunManifest(MANIFEST)
  publishLocation({ pathname: "/calendar", search: "?scope=all&month=2027-01" })
  bindNavigator((to) => {
    const [pathname, search] = to.split("?")
    publishLocation({ pathname, search: search ? `?${search}` : "" })
  })
  Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true })
  uninstall = installPageHook()
})

afterEach(() => {
  uninstall()
  bindNavigator(null)
  setRunManifest(null)
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

function page(html: string) {
  document.body.innerHTML = html
}

describe("controls", () => {
  it("lists what a person can click, by name, without the chat or links off the site", () => {
    page(`
      <div role="tablist">
        <button role="tab" aria-selected="true">Watchlist</button>
        <button role="tab" aria-selected="false">Mine</button>
        <button role="tab">All tenders</button>
      </div>
      <button>Today</button><button>Today</button>
      <a href="/tenders?q=road">Road tenders</a>
      <button disabled>Can't press</button>
      <div data-agent-overlay><button>Send</button></div>
      <input type="file" aria-label="Upload" />`)
    const controls = listControls()
    expect(controls).toContainEqual({ role: "tab", name: "Watchlist", state: "selected" })
    expect(controls).toContainEqual({ role: "button", name: "Today", count: 2 })
    expect(controls).toContainEqual({ role: "link", name: "Road tenders", href: "/tenders?q=road" })
    const names = controls.map((c) => c.name)
    expect(names).not.toContain("Send")
    expect(names).not.toContain("Can't press")
    expect(names).not.toContain("Upload")
  })

  it("finds a control the way a person names it", () => {
    page(`<button role="tab">All tenders</button><button>Mine</button><button>Save draft</button>`)
    expect(findControl("tab", "mine").el?.textContent).toBe("Mine") // a toggle button counts as a tab
    expect(findControl(undefined, "all").el?.textContent).toBe("All tenders")
    expect(findControl("button", "save").el?.textContent).toBe("Save draft")
    expect(findControl("button", "publish").el).toBeNull()
  })
})

describe("click", () => {
  it("clicks a tab with pointer and mouse events, as Radix needs", async () => {
    page(`<button role="tab" id="mine">Mine</button>`)
    const seen: string[] = []
    const el = document.getElementById("mine")!
    for (const type of ["pointerdown", "mousedown", "click"]) el.addEventListener(type, () => seen.push(type))
    const r = await runAction("click", { role: "tab", name: "Mine" })
    expect(r).toMatchObject({ ok: true, clicked: { role: "tab", name: "Mine" } })
    expect(seen).toEqual(["pointerdown", "mousedown", "click"])
  })

  it("says what is there when nothing matches, and refuses links off the site", async () => {
    page(`<button>Watchlist</button><a href="https://example.org/x">Elsewhere</a>`)
    const none = await runAction("click", { role: "tab", name: "Drafts" })
    expect(none).toMatchObject({ ok: false, error: "no_match" })
    expect(none.controls?.map((c) => c.name)).toContain("Watchlist")
    expect(await runAction("click", { name: "Elsewhere" })).toMatchObject({ ok: false, error: "not_allowed" })
  })

  it("arms a real Playwright click on the control through the hook", async () => {
    page(`<button role="tab">All tenders</button>`)
    const armed = await window.__tenderhubAgent!.armClick("tab", "all tenders")
    expect(armed).toMatchObject({ clicked: { role: "tab", name: "All tenders" } })
    expect(document.querySelector(armed.target!)?.textContent).toBe("All tenders")
  })
})

describe("navigate keeps the page's other filters", () => {
  it("changes only what the query names on the same page", async () => {
    const next = await runAction("navigate", { route_id: "calendar", query: { month: "2027-02" } })
    expect(new URL(String(next.path), "http://x").search).toBe("?scope=all&month=2027-02")
    const reset = await runAction("navigate", { route_id: "calendar", query: { scope: "mine" }, reset_query: true })
    expect(reset.path).toBe("/calendar?scope=mine")
    const cleared = await runAction("navigate", { route_id: "calendar", query: { scope: "" } })
    expect(cleared.path).toBe("/calendar")
    const other = await runAction("navigate", { route_id: "tenders" })
    expect(other.path).toBe("/tenders")
  })
})

describe("problems", () => {
  it("reports field errors, error alerts, error pages and open dialogs on screen", () => {
    page(`
      <div data-slot="field" data-invalid="true">
        <label data-slot="field-label">Contact email<span>*</span></label>
        <input data-agent-field="contact_email" aria-invalid="true" />
        <div data-slot="field-error" role="alert">Enter a valid email</div>
      </div>
      <input name="boq.1.quantity" aria-invalid="true" aria-label="Line 2 Quantity" title="Qty > 0" />
      <div data-slot="alert" data-variant="destructive">Import failed</div>
      <div data-slot="alert" data-variant="default">Ready to publish</div>
      <div data-agent-problem="no_access">You don't have access to this</div>
      <div role="alertdialog" data-state="open"><h2 data-slot="alert-dialog-title">Delete draft?</h2></div>`)
    const p = readProblems(markProblems())
    expect(p.fields).toEqual([
      { name: "contact_email", label: "Contact email", message: "Enter a valid email" },
      { name: "boq.1.quantity", label: "BOQ line 2 · Line 2 Quantity", message: "Qty > 0" },
    ])
    expect(p.alerts).toEqual([{ tone: "error", text: "Import failed" }])
    expect(p.states).toEqual([{ kind: "no_access", text: "You don't have access to this" }])
    expect(p.dialogs).toEqual(["Delete draft?"])
    expect(p.blocking).toBe(true)
  })

  it("catches error toasts and failed saves that happened during a step", async () => {
    page("")
    const since = markProblems()
    toast.error("Couldn't save the draft", { description: "Contact email is required." })
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ error: { code: "validation_error", message: "Some fields are invalid.", details: [{ loc: ["body", "boq", 0, "quantity"], msg: "must be > 0" }] } }),
          { status: 422 },
        ),
      ),
    )
    await expect(http.patch("/tenders/t1", { boq: [] })).rejects.toBeInstanceOf(ApiError)
    const p = readProblems(since)
    expect(p.toasts).toEqual([{ type: "error", title: "Couldn't save the draft", description: "Contact email is required." }])
    expect(p.api).toEqual([
      {
        method: "PATCH",
        path: "/tenders/t1",
        status: 422,
        code: "validation_error",
        message: "Some fields are invalid.",
        fields: { "boq.0.quantity": "must be > 0" },
      },
    ])
    expect(p.blocking).toBe(true)
    // A later mark starts clean.
    expect(readProblems(markProblems()).api).toEqual([])
    expect(apiFailures().at(-1)?.path).toBe("/tenders/t1")
  })

  it("attaches what went wrong to an action's result", async () => {
    page(`<button id="b">Save</button>`)
    document.getElementById("b")!.addEventListener("click", () => toast.error("Couldn't save"))
    const r = await runAction("click", { name: "Save" })
    expect(r.ok).toBe(true)
    expect(r.problems?.toasts).toEqual([{ type: "error", title: "Couldn't save" }])
  })
})

describe("table rows", () => {
  it("shapes eligibility, BOQ and cover rows the way the wizard keeps them", () => {
    const elig = normalizeRows("eligibility", [{ type: "Financial", description: "Turnover ≥ ₹12 crore" }]) as Record<string, unknown>[]
    expect(elig[0]).toMatchObject({ type: "financial", description: "Turnover ≥ ₹12 crore", mandatory: true })
    expect(String(elig[0].id)).toMatch(/^agent-/)
    expect(normalizeRows("boq", [{ description: "Piles", unit: "Rmt", qty: "3,000", rate: "₹18,500" }])).toEqual([
      { line_no: 1, item_code: null, description: "Piles", unit: "Rmt", quantity: 3000, estimated_rate: 18500, gst_pct: 18 },
    ])
    expect(normalizeRows("cover_details", '[{"name":"Technical","doc_types":"PDF"}]')).toEqual([
      { no: 1, name: "Technical", doc_types: "PDF" },
    ])
    expect(typeof normalizeRows("boq", "not json")).toBe("symbol")
  })
})
