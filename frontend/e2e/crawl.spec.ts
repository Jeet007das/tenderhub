import { expect, test } from "@playwright/test"
import { expectHealthy, login, sidebarLinks, watchErrors } from "./helpers"

// Every role signs in and opens every page its server-driven sidebar offers; each must render without errors.
const ROLES: Array<[string, { mustSee: string[]; mustNotSee: string[] }]> = [
  ["admin@demo.example", { mustSee: ["/admin/users", "/admin/features", "/admin/menus", "/admin/roles"], mustNotSee: [] }],
  ["officer@demo.example", { mustSee: ["/manage/tenders", "/dashboard", "/evaluation"], mustNotSee: ["/admin/users", "/bids"] }],
  ["evaluator@demo.example", { mustSee: ["/evaluation"], mustNotSee: ["/admin/users", "/manage/tenders"] }],
  ["bidder@demo.example", { mustSee: ["/tenders", "/bids", "/watchlist"], mustNotSee: ["/admin/users", "/manage/tenders"] }],
  ["auditor@demo.example", { mustSee: ["/admin/audit"], mustNotSee: ["/admin/users", "/manage/tenders"] }],
  ["viewer@demo.example", { mustSee: ["/tenders"], mustNotSee: ["/admin/users", "/bids", "/manage/tenders"] }],
]

for (const [email, rules] of ROLES) {
  test(`${email.split("@")[0]}: sidebar matches role and every page renders`, async ({ page }) => {
    test.setTimeout(180_000)
    await login(page, email)
    const links = await sidebarLinks(page)
    for (const p of rules.mustSee) expect(links, `${email} should see ${p}`).toContain(p)
    for (const p of rules.mustNotSee) expect(links, `${email} should not see ${p}`).not.toContain(p)
    for (const href of links) {
      const problems = watchErrors(page)
      await page.goto(href)
      await expect(page).not.toHaveURL(/\/login/)
      await expectHealthy(page, problems, `${email} ${href}`)
      page.removeAllListeners("response")
      page.removeAllListeners("pageerror")
    }
  })
}
