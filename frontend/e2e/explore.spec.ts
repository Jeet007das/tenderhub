import { expect, test } from "@playwright/test"
import { expectHealthy, login, watchErrors } from "./helpers"

test("bidder searches, filters by URL, opens a tender and browses its tabs", async ({ page }) => {
  const problems = watchErrors(page)
  await login(page, "bidder@demo.example")
  await page.goto("/tenders")
  const search = page.getByRole("combobox", { name: "Search tenders" })
  await search.fill("road")
  await search.press("Enter")
  await expect(page).toHaveURL(/q=road/)
  const first = page.locator('a[href^="/tenders/"]').first()
  await expect(first).toBeVisible()

  // Typo tolerance end to end.
  await search.fill("contruction")
  await search.press("Enter")
  await expect(page.locator('a[href^="/tenders/"]').first()).toBeVisible()

  await page.locator('a[href^="/tenders/"]').first().click()
  await expect(page).toHaveURL(/\/tenders\/[0-9a-f-]{36}/)
  for (const tab of ["Eligibility", "BOQ", "Documents", "Corrigenda", "Overview"]) {
    const trigger = page.getByRole("tab", { name: new RegExp(`^${tab}`) })
    if (await trigger.count()) await trigger.first().click()
  }
  await expectHealthy(page, problems, "tender detail")
})

test("statewise map drills into a state", async ({ page }) => {
  const problems = watchErrors(page)
  await login(page, "viewer@demo.example")
  await page.goto("/states")
  const mh = page.getByRole("listitem", { name: /^Maharashtra:/ }).first()
  await expect(mh).toBeVisible()
  await mh.click()
  await expect(page).toHaveURL(/\/states\/MH/)
  await expectHealthy(page, problems, "state detail")
})

test("admin turns a feature off and the bidder's menu loses it, then it comes back", async ({ browser }) => {
  const admin = await browser.newPage()
  const bidder = await browser.newPage()
  await login(admin, "admin@demo.example")
  await login(bidder, "bidder@demo.example")
  const token = await admin.evaluate(async () => {
    const r = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    return (await r.json()).access_token as string
  })
  const setFeature = (enabled: boolean) =>
    admin.evaluate(
      async ([t, on]) =>
        (await fetch("/api/admin/features/calendar", {
          method: "PATCH",
          headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: on }),
        })).status,
      [token, enabled] as const,
    )
  try {
    expect(await setFeature(false)).toBe(200)
    await bidder.waitForTimeout(3500) // feature cache in services is 3 s
    await bidder.goto("/dashboard")
    const sidebar = bidder.locator('[data-sidebar="sidebar"]').first()
    await expect(sidebar.getByRole("link", { name: "Explore tenders" })).toBeVisible()
    await expect(sidebar.getByRole("link", { name: "Calendar" })).toHaveCount(0)
  } finally {
    expect(await setFeature(true)).toBe(200)
  }
  await bidder.waitForTimeout(3500)
  await bidder.goto("/dashboard")
  await expect(bidder.locator('[data-sidebar="sidebar"]').first().getByRole("link", { name: "Calendar" })).toBeVisible()
})
