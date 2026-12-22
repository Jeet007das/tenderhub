import { expect, type Page } from "@playwright/test"

export const PASSWORD = "Tender@2026!"

export async function login(page: Page, email: string) {
  await page.goto("/login")
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 })
}

/** Collects failed API calls and uncaught page errors so a test can assert the page is healthy. */
export function watchErrors(page: Page) {
  const problems: string[] = []
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`))
  page.on("response", (res) => {
    const url = new URL(res.url())
    if (url.pathname.startsWith("/api/") && res.status() >= 500) problems.push(`${res.status()} ${url.pathname}`)
    // 404/422 on a GET usually means a contract mismatch between page and service.
    if (url.pathname.startsWith("/api/") && res.request().method() === "GET" && [404, 405, 422].includes(res.status()))
      problems.push(`${res.status()} GET ${url.pathname}${url.search}`)
  })
  return problems
}

export async function expectHealthy(page: Page, problems: string[], where: string) {
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  // Soft assertions: a crawl reports every broken page, not just the first.
  await expect.soft(page.getByText("Something broke on this page"), `${where}: route error`).toHaveCount(0, { timeout: 3_000 })
  await expect.soft(page.getByText("Something went wrong"), `${where}: error state`).toHaveCount(0, { timeout: 3_000 })
  expect.soft(problems, `${where}: failed requests / page errors`).toEqual([])
}

/** All sidebar links currently visible (server-driven navigation). */
export async function sidebarLinks(page: Page): Promise<string[]> {
  const sidebar = page.locator('[data-sidebar="sidebar"]').first()
  await expect(sidebar).toBeVisible()
  // The menu is server-driven: wait until it has loaded (more than the static Dashboard link).
  await expect.poll(async () => sidebar.locator('a[href^="/"]').count(), { timeout: 20_000 }).toBeGreaterThan(3)
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  const hrefs = await sidebar.locator('a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))
  return [...new Set(hrefs)].filter((h) => h && h !== "/" && !h.startsWith("/profile"))
}
