import type { RouteObject } from "react-router"
import { describe, expect, it } from "vitest"

import { allRoutes, buildManifest, matchRoute, routeIdFor } from "../catalog"
import { TENDER_WIZARD_DEPENDS, TENDER_WIZARD_FIELD_NAMES } from "../forms"

const el = <div />

// A small tree shaped like src/app/router.tsx: public auth pages, then the app shell with guarded pages.
const ROUTES: RouteObject[] = [
  { path: "/login", element: el },
  { path: "/invite/:token", element: el },
  {
    path: "/",
    element: el,
    children: [
      { index: true, element: el, handle: { crumb: "Dashboard" } },
      { path: "tenders", children: [{ index: true, element: el, handle: { crumb: "Explore tenders", guard: { perm: "tender.read" } } }, { path: ":id", element: el, handle: { crumb: "Tender", guard: { perm: "tender.read" } } }] },
      {
        path: "manage/tenders",
        children: [
          { index: true, element: el, handle: { crumb: "My tenders", guard: { perm: "tender.create" } } },
          { path: "new", element: el, handle: { crumb: "New tender", guard: { perm: "tender.create" } } },
          { path: ":id/edit", element: el, handle: { crumb: "Edit tender", guard: { perm: "tender.create" } } },
        ],
      },
      { path: "assistant", element: el, handle: { crumb: "AI assistant", guard: { perm: "ai.chat" } } },
      { path: "admin/agent", element: el, handle: { crumb: "Agent sessions", guard: { perm: "ai.ui_agent", feature: "ui_agent" } } },
      { path: "*", element: el },
    ],
  },
]

describe("catalog", () => {
  it("names routes by their path segments", () => {
    expect(routeIdFor("/manage/tenders/:id/edit")).toBe("manage.tenders.id.edit")
    expect(routeIdFor("/tenders")).toBe("tenders")
    expect(routeIdFor("/")).toBe("home")
  })

  it("lists app pages only: no auth or invite pages, no catch-all, not the assistant itself", () => {
    const ids = allRoutes(ROUTES).map((r) => r.id)
    expect(ids).toEqual(["home", "tenders", "tenders.id", "manage.tenders", "manage.tenders.new", "manage.tenders.id.edit", "admin.agent"])
    const explore = allRoutes(ROUTES).find((r) => r.id === "tenders")
    expect(explore?.query?.states).toMatch(/state codes/)
  })

  it("filters the manifest by permission and feature, with the forms and actions of the pages left", async () => {
    const officer = await buildManifest({ can: (p) => p === "tender.read", feature: () => true }, ROUTES)
    expect(officer.routes.map((r) => r.id)).toEqual(["home", "tenders", "tenders.id"])
    expect(officer.forms).toEqual([])
    expect(officer.actions.map((a) => a.id)).toEqual(["tender.watch", "tender.unwatch"])

    const buyer = await buildManifest({ can: () => true, feature: (k) => k !== "ui_agent" }, ROUTES)
    expect(buyer.routes.map((r) => r.id)).toContain("manage.tenders.new")
    expect(buyer.routes.map((r) => r.id)).not.toContain("admin.agent")
    expect(buyer.forms.map((f) => f.id)).toEqual(["tender_wizard"])
    expect(buyer.actions.map((a) => a.id)).toEqual(expect.arrayContaining(["tender.save_draft", "tender.publish"]))
    expect(buyer.routes[0]).not.toHaveProperty("guard")
  })

  it("matches the most specific route", async () => {
    const routes = (await buildManifest({ can: () => true, feature: () => true }, ROUTES)).routes
    expect(matchRoute(routes, "/manage/tenders/new")?.id).toBe("manage.tenders.new")
    expect(matchRoute(routes, "/manage/tenders/abc/edit")?.id).toBe("manage.tenders.id.edit")
    expect(matchRoute(routes, "/tenders/abc")?.id).toBe("tenders.id")
    expect(matchRoute(routes, "/login")).toBeNull()
  })

  it("describes the wizard's fields with their dependencies", () => {
    expect(TENDER_WIZARD_FIELD_NAMES).toEqual(expect.arrayContaining(["title", "state_code", "district", "bid_submission_end", "estimated_value"]))
    expect(TENDER_WIZARD_DEPENDS).toMatchObject({ district: "state_code", category: "domain_key" })
  })
})
