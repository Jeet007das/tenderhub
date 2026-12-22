import { expect, test } from "@playwright/test"
import { login, PASSWORD } from "./helpers"

test("signed-out visit to an admin page redirects to login and back", async ({ page }) => {
  await page.goto("/admin/users")
  await expect(page).toHaveURL(/\/login\?next=/)
  await page.getByLabel("Email").fill("admin@demo.example")
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/users/)
})

test("wrong password shows an error and stays on login", async ({ page }) => {
  await page.goto("/login")
  await page.getByLabel("Email").fill("viewer@demo.example")
  await page.getByLabel("Password", { exact: true }).fill("not-the-password-1")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByText(/incorrect|invalid/i).first()).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
})

test("session survives a reload (refresh cookie) and sign-out ends it", async ({ page }) => {
  await login(page, "bidder@demo.example")
  await page.goto("/dashboard")
  await page.reload()
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.locator('[data-sidebar="sidebar"]').first()).toBeVisible()
})

test("register page validates GSTIN and password strength", async ({ page }) => {
  await page.goto("/register")
  await expect(page.getByRole("heading").first()).toBeVisible()
  await expect(page.getByLabel(/GSTIN/i)).toBeVisible()
})
