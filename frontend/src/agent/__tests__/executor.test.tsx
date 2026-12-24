import { act, renderHook } from "@testing-library/react"
import { useForm } from "react-hook-form"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { AgentManifest } from "@/lib/types"

import { TENDER_WIZARD_DEPENDS, TENDER_WIZARD_FIELDS } from "../forms"
import { checkQuery, hintChoices, pageState, runAction } from "../executor"
import { agentRegistry, useAgentAction, useAgentForm, useAgentView, type AgentFormHandle } from "../registry"
import { bindNavigator, publishLocation, setRunManifest } from "../runtime"

const MANIFEST: AgentManifest = {
  app: "tenderhub",
  routes: [
    { id: "home", path: "/", title: "Dashboard" },
    { id: "tenders", path: "/tenders", title: "Explore tenders" },
    { id: "tenders.id", path: "/tenders/:id", title: "Tender" },
    { id: "manage.tenders.new", path: "/manage/tenders/new", title: "New tender" },
    {
      id: "calendar",
      path: "/calendar",
      title: "Calendar",
      query: { scope: "watchlist | mine | all", month: "month shown, yyyy-MM (e.g. 2027-01)" },
    },
  ],
  forms: [{ id: "tender_wizard", title: "Tender wizard", route_ids: ["manage.tenders.new"], fields: TENDER_WIZARD_FIELDS }],
  actions: [],
}

/** A form handle over a plain object, recording what was set and in which order. */
function fakeForm(initial: Record<string, unknown>, opts: { dirty?: boolean; autosaves?: boolean } = {}) {
  const values = { ...initial }
  const order: string[] = []
  const handle: AgentFormHandle = {
    id: "tender_wizard",
    fields: TENDER_WIZARD_FIELDS.map((f) => f.name),
    dependsOn: TENDER_WIZARD_DEPENDS,
    getValues: () => values,
    setValue: (name, value) => {
      values[name] = value
      order.push(name)
    },
    validate: async () => undefined,
    errors: (): Record<string, string> => (typeof values.title === "string" && values.title.length < 5 ? { title: "At least 5 characters" } : {}),
    dirty: () => Boolean(opts.dirty),
    autosaves: () => Boolean(opts.autosaves),
    step: () => "basics",
    reveal: vi.fn(),
  }
  return { handle, values, order }
}

beforeEach(() => {
  agentRegistry.reset()
  setRunManifest(MANIFEST)
  publishLocation({ pathname: "/", search: "" })
  bindNavigator((to) => {
    const [pathname, search] = to.split("?")
    publishLocation({ pathname, search: search ? `?${search}` : "" })
  })
})

afterEach(() => {
  bindNavigator(null)
  setRunManifest(null)
  vi.useRealTimers()
})

describe("navigate", () => {
  it("opens a manifest page by route id, with params and query, and reports where it landed", async () => {
    const r = await runAction("navigate", { route_id: "tenders", query: { states: ["MH", "KA"], q: "road", mse_preference: false } })
    expect(r.ok).toBe(true)
    expect(r.route_id).toBe("tenders")
    const url = new URL(String(r.path), "http://x")
    expect(url.pathname).toBe("/tenders")
    expect(url.searchParams.get("states")).toBe("MH,KA")
    expect(url.searchParams.get("q")).toBe("road")
    expect(url.searchParams.has("mse_preference")).toBe(false)
    expect(r.page).toMatchObject({ route_id: "tenders", title: "Explore tenders" })

    const detail = await runAction("navigate", { route_id: "tenders.id", params: { id: "t-1" } })
    expect(detail).toMatchObject({ ok: true, path: "/tenders/t-1", route_id: "tenders.id" })
  })

  it("accepts only the URL options a page declares, and only their listed values", async () => {
    const all = await runAction("navigate", { route_id: "calendar", query: { scope: "all", month: "2027-01" } })
    expect(all).toMatchObject({ ok: true, path: "/calendar?scope=all&month=2027-01" })
    const typo = await runAction("navigate", { path: "/calendar?scope=alltenders" })
    expect(typo).toMatchObject({ ok: false, error: "bad_query" })
    expect(typo.message).toMatch(/watchlist, mine, all/)
    const unknown = await runAction("navigate", { route_id: "calendar", query: { view: "list" } })
    expect(unknown).toMatchObject({ ok: false, error: "bad_query" })
    expect(unknown.message).toMatch(/scope, month/)
    // A page that declares no options is left alone.
    expect(await runAction("navigate", { path: "/tenders?anything=1" })).toMatchObject({ ok: true })
  })

  it("reads choices out of option hints", () => {
    expect(hintChoices("watchlist | mine | all")).toEqual(["watchlist", "mine", "all"])
    expect(hintChoices("all | mine (my organisation's tenders)")).toEqual(["all", "mine"])
    expect(hintChoices("6 | 12 | 24")).toEqual(["6", "12", "24"])
    expect(hintChoices("free-text search")).toBeNull()
    expect(checkQuery(null, "?x=1")).toBeNull()
  })

  it("refuses pages outside the manifest and missing params", async () => {
    expect(await runAction("navigate", { path: "/admin/users" })).toMatchObject({ ok: false, error: "unknown_route" })
    expect(await runAction("navigate", { route_id: "admin.users" })).toMatchObject({ ok: false, error: "unknown_route" })
    expect(await runAction("navigate", { route_id: "tenders.id" })).toMatchObject({ ok: false, error: "unknown_route" })
    expect(await runAction("navigate", {})).toMatchObject({ ok: false, error: "unknown_route" })
  })

  it("won't leave a form with unsaved changes unless forced, but leaves an autosaving one", async () => {
    publishLocation({ pathname: "/manage/tenders/new", search: "" })
    const dirty = fakeForm({ title: "Road" }, { dirty: true })
    const off = agentRegistry.registerForm(dirty.handle)
    expect(await runAction("navigate", { path: "/tenders" })).toMatchObject({ ok: false, error: "unsaved_changes" })
    expect(await runAction("navigate", { path: "/tenders", force: true })).toMatchObject({ ok: true, path: "/tenders" })
    off()

    publishLocation({ pathname: "/manage/tenders/new", search: "" })
    agentRegistry.registerForm(fakeForm({}, { dirty: true, autosaves: true }).handle)
    expect(await runAction("navigate", { path: "/tenders" })).toMatchObject({ ok: true })
  })
})

describe("fill_form", () => {
  it("sets parents before dependants, normalizes values by type and reports skipped fields", async () => {
    const { handle, values, order } = fakeForm({ title: "" })
    agentRegistry.registerForm(handle)
    const r = await runAction("fill_form", {
      form_id: "tender_wizard",
      values: {
        district: "Pune",
        state_code: "MH",
        title: "Resurfacing of NH-48",
        estimated_value: "₹2,40,00,000",
        mse_preference: "yes",
        bid_submission_end: "2027-01-15T17:00:00+05:30",
        bid_validity_days: "ninety",
        boq_items: [],
      },
    })
    expect(r.ok).toBe(true)
    expect(order.indexOf("state_code")).toBeLessThan(order.indexOf("district"))
    expect(values).toMatchObject({
      district: "Pune",
      state_code: "MH",
      estimated_value: 24000000,
      mse_preference: true,
      bid_submission_end: "2027-01-15T11:30:00.000Z",
    })
    expect(r.set).toEqual(expect.arrayContaining(["state_code", "district", "title", "estimated_value"]))
    expect(r.skipped).toMatchObject({ bid_validity_days: expect.any(String), boq_items: expect.any(String) })
    expect(r.errors).toEqual({})
    expect(handle.reveal).toHaveBeenCalled()
  })

  it("clears a dependant when its parent changes and returns the errors of the fields it set", async () => {
    const { handle, values } = fakeForm({ state_code: "KA", district: "Mysuru" })
    agentRegistry.registerForm(handle)
    const r = await runAction("fill_form", { form_id: "tender_wizard", values: { state_code: "MH", title: "Road" } })
    expect(values.district).toBeNull()
    expect(r.errors).toEqual({ title: "At least 5 characters" })
  })

  it("waits for the form, then reports form_not_found", async () => {
    vi.useFakeTimers()
    const pending = runAction("fill_form", { form_id: "tender_wizard", values: { title: "Hello world" } })
    await vi.advanceTimersByTimeAsync(8100)
    expect(await pending).toMatchObject({ ok: false, error: "form_not_found" })
  })
})

describe("press, read_view and highlight", () => {
  it("runs a registered action and reports its outcome", async () => {
    agentRegistry.registerAction("tender.save_draft", async () => ({ ok: true, path: "/manage/tenders/t-9/edit", detail: { tender_id: "t-9" } }))
    agentRegistry.registerAction("tender.publish", async () => ({ ok: false, message: "Publishing was blocked." }))
    agentRegistry.registerAction("tender.next", () => {
      throw new Error("boom")
    })
    expect(await runAction("press", { action_id: "tender.save_draft" })).toMatchObject({ ok: true, path: "/manage/tenders/t-9/edit", detail: { tender_id: "t-9" } })
    expect(await runAction("press", { action_id: "tender.publish" })).toMatchObject({ ok: false, error: "failed", message: "Publishing was blocked." })
    expect(await runAction("press", { action_id: "tender.next" })).toMatchObject({ ok: false, error: "failed", message: "boom" })
  })

  it("reports an action that never appears", async () => {
    vi.useFakeTimers()
    const pending = runAction("press", { action_id: "tender.watch" })
    await vi.advanceTimersByTimeAsync(3200)
    expect(await pending).toMatchObject({ ok: false, error: "action_not_found" })
  })

  it("describes the page: route, forms (long values trimmed), actions and view data", async () => {
    publishLocation({ pathname: "/manage/tenders/new", search: "?step=basics" })
    agentRegistry.registerForm(fakeForm({ title: "Road works", description: "x".repeat(400), secret_field: "no" }).handle)
    agentRegistry.registerAction("tender.next", () => ({ ok: true }))
    agentRegistry.registerView(() => ({ total: 3 }))
    const r = await runAction("read_view", {})
    expect(r.page).toMatchObject({
      path: "/manage/tenders/new?step=basics",
      route_id: "manage.tenders.new",
      title: "New tender",
      actions: ["tender.next"],
      data: { total: 3 },
    })
    const form = r.page.forms[0]
    expect(form.values.title).toBe("Road works")
    expect(String(form.values.description)).toHaveLength(301)
    expect(form.values).not.toHaveProperty("secret_field")
  })

  it("highlights a field by name", async () => {
    document.body.innerHTML = '<input name="title" />'
    const el = document.querySelector("input")!
    el.scrollIntoView = vi.fn()
    expect(await runAction("highlight", { field: "title" })).toMatchObject({ ok: true })
    expect(el.classList.contains("agent-highlight")).toBe(true)
    document.body.innerHTML = ""
  })

  it("rejects unknown actions", async () => {
    expect(await runAction("send_email", {})).toMatchObject({ ok: false, error: "unknown_action" })
  })
})

describe("registry hooks", () => {
  it("registers a react-hook-form form, its actions and view while mounted", async () => {
    const save = vi.fn(() => ({ ok: true }))
    const { result, unmount } = renderHook(() => {
      const form = useForm<{ title: string; state_code: string | null; district: string | null }>({
        defaultValues: { title: "", state_code: null, district: null },
      })
      useAgentForm("tender_wizard", form, { fields: ["title", "state_code", "district"], dependsOn: { district: "state_code" } })
      useAgentAction("tender.save_draft", save)
      useAgentView(() => ({ total: 1 }))
      return form
    })
    expect(agentRegistry.actionIds()).toEqual(["tender.save_draft"])
    expect(pageState().forms[0]).toMatchObject({ id: "tender_wizard", dirty: false })

    await act(async () => {
      await runAction("fill_form", { form_id: "tender_wizard", values: { title: "Bridge repair works" } })
    })
    expect(result.current.getValues("title")).toBe("Bridge repair works")
    expect(pageState().forms[0]).toMatchObject({ dirty: true, values: { title: "Bridge repair works" } })

    unmount()
    expect(agentRegistry.allForms()).toEqual([])
    expect(agentRegistry.actionIds()).toEqual([])
    expect(agentRegistry.viewData()).toBeUndefined()
  })
})
