import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"

test("signs in to the requested route and restores saved addresses on reload", async ({ page, context }) => {
  const email = `${randomUUID()}@example.com`
  const password = "browser-test-password"
  await page.goto("/addresses")
  await expect(page).toHaveURL(/\/login$/)
  await page.getByRole("button", { name: "Create An Account" }).click()
  await page.getByLabel("Name").fill("Browser Shopper")
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Create Account" }).click()
  await expect(page).toHaveURL(/\/addresses$/)

  await page.getByRole("button", { name: "Account menu" }).click()
  await page.getByRole("button", { name: "Logout" }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.goto("/addresses")
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Login", exact: true }).click()
  await expect(page).toHaveURL(/\/addresses$/)

  const dialog = page.getByRole("dialog")
  for (const label of ["Home", "Work"]) {
    await page.getByRole("button", { name: "Add Address" }).click()
    await expect(dialog.getByLabel("Label")).toBeFocused()
    await dialog.getByLabel("Label").fill(label === "Home" ? "  " : label)
    await dialog.getByLabel("Street address").fill("10 Market Street")
    await dialog.getByLabel("City").fill("Lagos")
    await dialog.getByLabel("State").fill("Lagos")
    await dialog.getByLabel("Zip code").fill("100001")
    if (label === "Home") {
      await dialog.getByRole("button", { name: "Save Address" }).click()
      await expect(dialog.getByLabel("Label")).toHaveAttribute("aria-invalid", "true")
      await dialog.getByLabel("Label").fill(label)
      const create = "**/api/addresses"
      const dropFirstResponse = async (route: import("@playwright/test").Route) => {
        if (route.request().method() !== "POST") return route.continue()
        const response = await route.fetch()
        expect(response.status()).toBe(201)
        await route.abort()
      }
      await page.route(create, dropFirstResponse, { times: 1 })
      await dialog.getByRole("button", { name: "Save Address" }).click()
      await expect(dialog.getByRole("alert")).toBeVisible()
    }
    await dialog.getByRole("button", { name: "Save Address" }).click()
    await expect(page.getByText(label, { exact: true })).toHaveCount(1)
  }
  await page.getByRole("button", { name: "Set as default", exact: true }).first().click()
  await expect(page.getByText("Home", { exact: true }).locator("..").getByText("Default")).toBeVisible()
  await page.getByRole("button", { name: "Set as default", exact: true }).click()
  await expect(page.getByText("Work", { exact: true }).locator("..").getByText("Default")).toBeVisible()
  await page.reload()
  await expect(page).toHaveURL(/\/addresses$/)
  await expect(page.getByText("Work", { exact: true }).locator("..").getByText("Default")).toBeVisible()
  await expect(page.getByText("Default", { exact: true })).toHaveCount(1)

  const sibling = await context.newPage()
  await sibling.goto("/addresses")
  await expect(sibling.getByText("Work", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Account menu" }).click()
  await page.getByRole("button", { name: "Logout" }).click()
  await expect(sibling).toHaveURL(/\/login$/)
})

test("allows signing in while local storage is blocked", async ({ page }) => {
  const errors: Error[] = []
  page.on("pageerror", (error) => errors.push(error))
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => { throw new DOMException("Storage blocked", "SecurityError") },
    })
  })
  await page.goto("/addresses")
  await expect(page).toHaveURL(/\/login$/)
  await page.getByRole("button", { name: "Create An Account" }).click()
  await page.getByLabel("Name").fill("Browser Shopper")
  await page.getByLabel("Email").fill(`${randomUUID()}@example.com`)
  await page.getByLabel("Password").fill("browser-test-password")
  await page.getByRole("button", { name: "Create Account" }).click()
  await expect(page).toHaveURL(/\/addresses$/)
  await expect(page.getByText("No saved addresses")).toBeVisible()
  await page.reload()
  await expect(page).toHaveURL(/\/login$/)
  expect(errors).toEqual([])
})
