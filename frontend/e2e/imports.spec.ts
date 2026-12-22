import { expect, test, type Page } from "@playwright/test"
import { expectHealthy, login, watchErrors } from "./helpers"

// CSV import of real tenders: an administrator lists tenders from another portal, an officer gets drafts only.
// The listing created here is cancelled at the end, as the API smoke test does.

async function cancelTender(page: Page, id: string) {
  const status = await page.evaluate(async (tenderId) => {
    const refresh = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    const token = (await refresh.json()).access_token as string
    const r = await fetch(`/api/tenders/${tenderId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "E2E test clean-up" }),
    })
    return r.status
  }, id)
  expect(status).toBe(200)
}

function closing(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000)
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`
}

test("admin previews and imports a CSV of listings from another portal", async ({ page }) => {
  const problems = watchErrors(page)
  await login(page, "admin@demo.example")
  await page.locator('[data-sidebar="sidebar"]').getByRole("link", { name: "Import tenders" }).click()
  await expect(page.getByRole("heading", { name: "Import tenders" })).toBeVisible()

  const ref = `E2E/IMPORT/${Date.now()}`
  const csv = [
    "Sl.No,Tender Reference Number,Tender Title,Organisation Chain,State,Tender Value in ₹,Bid Submission End Date,URL",
    `1,${ref},E2E imported listing for stationery,E2E Department,Ladakh,"₹1,50,000",${closing(20)},https://example.org/tender/1`,
    `2,${ref}-BAD,Broken row,E2E Department,Atlantis,lots,soon,`,
  ].join("\n")
  await page.getByRole("textbox", { name: "Source portal" }).fill("E2E portal")
  await page.getByTestId("import-file").setInputFiles({ name: "e2e.csv", mimeType: "text/csv", buffer: Buffer.from(csv) })

  await expect(page.getByText("Check the preview")).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId("import-row")).toHaveCount(2)
  await expect(page.getByText("Sl.No")).toBeVisible()
  await expect(page.getByText("isn't an Indian state or union territory")).toBeVisible()

  await page.getByRole("button", { name: "Import 1 tender" }).click()
  await expect(page.getByText("Imported e2e.csv")).toBeVisible({ timeout: 20_000 })
  await page.getByRole("link", { name: "E2E imported listing for stationery" }).click()

  await page.waitForURL(/\/tenders\/[0-9a-f-]{36}$/)
  const id = page.url().split("/").pop() as string
  try {
    await expect(page.getByText("Imported · E2E portal")).toBeVisible()
    await expect(page.getByRole("link", { name: "Open on E2E portal" })).toHaveAttribute("href", "https://example.org/tender/1")
    await expect(page.getByText(/Bids, EMD and questions go through E2E portal/)).toBeVisible()
    await expectHealthy(page, problems, "imported tender")
  } finally {
    await cancelTender(page, id)
  }
})

test("an officer can import drafts but not listings", async ({ page }) => {
  const problems = watchErrors(page)
  await login(page, "officer@demo.example")
  await page.goto("/manage/tenders")
  await page.getByRole("link", { name: "Import CSV" }).click()
  await expect(page.getByRole("radio", { name: /listings from other portals/i })).toBeDisabled()
  await expect(page.getByRole("radio", { name: /our own tenders/i })).toBeChecked()
  await expectHealthy(page, problems, "officer import page")
})
