import { expect, test, type Page } from "@playwright/test"
import { expectHealthy, login, watchErrors } from "./helpers"

// Workflow pages: tender wizard (9 steps), publish, bid, evaluation workspace and the AI assistant.
// API calls made from the page reuse the signed-in session (refresh cookie → access token).

async function token(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const r = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    return (await r.json()).access_token as string
  })
}

async function api<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const t = await token(page)
  return page.evaluate(
    async ([m, p, b, tk]) => {
      const r = await fetch(`/api${p}`, {
        method: m as string,
        headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
        body: b === undefined ? undefined : JSON.stringify(b),
      })
      const text = await r.text()
      return { status: r.status, data: text ? JSON.parse(text) : null }
    },
    [method, path, body, t] as const,
  ) as Promise<{ status: number; data: T }>
}

function fullTender(title: string) {
  const end = new Date(Date.now() + 30 * 86_400_000)
  return {
    title,
    summary: "Created by the Playwright suite.",
    description: "Construction of a box culvert with approaches, as per drawings and specifications.",
    state_code: "MH", district: "Pune", domain_key: "civil-works", category: "Bridges & Flyovers",
    procurement_category: "works", tender_type: "open", form_of_contract: "item_rate", covers: 2,
    evaluation_method: "l1", estimated_value: 11_800_000, emd_amount: 236_000, bid_validity_days: 120,
    period_of_work_days: 365, bid_submission_end: end.toISOString(),
    bid_opening_at: new Date(end.getTime() + 2 * 3_600_000).toISOString(),
    contact_email: "officer@demo.example", mse_preference: true, emd_exempt_allowed: true,
    eligibility: [{ id: "fin-1", type: "financial", description: "Turnover of at least 1 Cr", mandatory: true }],
    boq: [
      { line_no: 1, description: "RCC M25", unit: "Cum", quantity: 100, estimated_rate: 50_000 },
      { line_no: 2, description: "Steel Fe500D", unit: "MT", quantity: 10, estimated_rate: 500_000 },
    ],
  }
}

const STEP_KEYS = ["basics", "location", "dates", "fees", "eligibility", "boq", "evaluation", "documents", "review"]

test.describe.serial("tender → bid lifecycle in the UI", () => {
  let tenderId = ""

  test("officer starts a tender in the wizard; publish errors map back to steps", async ({ page }) => {
    const problems = watchErrors(page)
    await login(page, "officer@demo.example")
    await page.goto("/manage/tenders/new")
    await page.getByLabel("Tender title").fill(`E2E draft ${Date.now()}`)
    await page.getByRole("button", { name: /Next/ }).click()
    // Moving on creates the draft and switches to its edit URL.
    await expect(page).toHaveURL(/\/manage\/tenders\/[0-9a-f-]{36}\/edit\?step=/, { timeout: 20_000 })
    const draftId = page.url().match(/tenders\/([0-9a-f-]{36})/)![1]
    await page.goto(`/manage/tenders/${draftId}/edit?step=review`)
    await page.getByRole("button", { name: /Publish tender/ }).click()
    await page.getByRole("button", { name: "Publish", exact: true }).click()
    await expect(page.getByText("Publishing was blocked")).toBeVisible()
    await expect(page.getByLabel(/to fix/).first()).toBeVisible()
    expect((await api(page, "DELETE", `/tenders/${draftId}`)).status).toBe(204)
    expect(problems.filter((p) => !p.includes("422"))).toEqual([])
  })

  test("officer reviews every wizard step of a complete draft and publishes it", async ({ page }) => {
    const problems = watchErrors(page)
    await login(page, "officer@demo.example")
    const created = await api<{ id: string }>(page, "POST", "/tenders", fullTender(`E2E culvert ${Date.now()}`))
    expect(created.status).toBe(201)
    tenderId = created.data.id
    for (const step of STEP_KEYS) {
      await page.goto(`/manage/tenders/${tenderId}/edit?step=${step}`)
      await expect(page.getByRole("navigation", { name: "Form steps" })).toBeVisible()
      await expectHealthy(page, problems, `wizard step ${step}`)
    }
    await expect(page.getByLabel(/to fix/)).toHaveCount(0)
    await page.getByRole("button", { name: /Publish tender/ }).click()
    await page.getByRole("button", { name: "Publish", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/tenders/${tenderId}$`), { timeout: 20_000 })
    await expect(page.getByText("Open").first()).toBeVisible()
  })

  test("bidder prepares, submits and withdraws a bid", async ({ page }) => {
    test.skip(!tenderId, "needs the published tender")
    const problems = watchErrors(page)
    await login(page, "bidder@demo.example")
    await page.goto(`/tenders/${tenderId}`)
    await page.getByRole("button", { name: /Prepare bid/ }).click()
    await expect(page).toHaveURL(/\/bids\/[0-9a-f-]{36}/, { timeout: 20_000 })
    const bidId = page.url().match(/bids\/([0-9a-f-]{36})/)![1]
    await expect(page.getByRole("form", { name: "Bid form" })).toBeVisible()
    await expectHealthy(page, problems, "bid page")
    // Fill the bid through the API (the form's own unit tests cover typing), then submit through the UI.
    const filled = await api<{ financial: { total_amount: number } }>(page, "PATCH", `/bids/${bidId}`, {
      technical: { compliance: [{ criterion_id: "fin-1", complies: true }], experience_years: 12 },
      financial: { items: [{ line_no: 1, rate: 47_500 }, { line_no: 2, rate: 475_000 }] },
      emd: { mode: "online", reference: "UTR123456", amount: 236_000 },
      declarations: { accept_terms: true, no_blacklisting: true },
    })
    expect(filled.status).toBe(200)
    expect(filled.data.financial.total_amount).toBe(11_210_000)
    await page.reload()
    const steps = page.getByRole("navigation", { name: "Form steps" })
    await expect(steps.getByText(/^\d+%$/).filter({ visible: true })).not.toHaveText("0%") // saved work counts
    await steps.getByRole("button", { name: /Review & submit/ }).last().click()
    await page.getByRole("button", { name: /Submit bid/ }).first().click()
    await page.getByRole("button", { name: "Submit bid", exact: true }).last().click()
    await expect(page.getByText("Bid submitted").first()).toBeVisible()
    await page.getByRole("button", { name: /Withdraw/ }).first().click()
    await page.getByRole("button", { name: "Withdraw bid", exact: true }).click()
    await expect(page.getByText("Bid withdrawn").first()).toBeVisible()
  })

  test.afterAll(async ({ browser }) => {
    if (!tenderId) return
    const page = await browser.newPage()
    await login(page, "officer@demo.example")
    await api(page, "POST", `/tenders/${tenderId}/cancel`, { reason: "E2E clean-up" })
    await page.close()
  })
})

test("evaluator opens the evaluation queue and a workspace", async ({ page }) => {
  const problems = watchErrors(page)
  await login(page, "evaluator@demo.example")
  await page.goto("/evaluation")
  await expect(page.getByRole("heading", { name: "Evaluation queue" })).toBeVisible()
  const open = page.locator('a[href^="/evaluation/"]').first()
  await expect(open).toBeVisible()
  await open.click()
  await expect(page).toHaveURL(/\/evaluation\/[0-9a-f-]{36}/)
  await expectHealthy(page, problems, "evaluation workspace")
})

test("assistant answers a procurement-rules question with a citation", async ({ page }) => {
  test.setTimeout(300_000) // local Ollama fallback can take 1–2 minutes
  await login(page, "bidder@demo.example")
  await page.goto("/assistant")
  const box = page.getByPlaceholder(/Ask about tenders/)
  await box.fill("What is the minimum bid submission period for an open tender under GFR 2017?")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText(/21 days|three weeks|3 weeks/i).first()).toBeVisible({ timeout: 240_000 })
  await expect(page.getByText(/procurement rules/i).first()).toBeVisible({ timeout: 30_000 })
})

test("a saved chat reopens with its history and can be continued", async ({ page }) => {
  test.setTimeout(180_000)
  await login(page, "bidder@demo.example")
  await page.goto("/assistant")
  await page.getByPlaceholder(/Ask about tenders/).fill("In one sentence, what does EMD stand for?")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText(/earnest money/i).first()).toBeVisible({ timeout: 120_000 })
  await page.waitForURL(/\/assistant\/[0-9a-f-]{36}/)
  // A full page load runs the history effect twice in development (StrictMode); it must still finish loading.
  await page.reload()
  await expect(page.getByText(/earnest money/i).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByLabel("Message the assistant")).toBeEnabled()
})
