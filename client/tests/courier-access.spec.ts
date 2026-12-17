import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"

const adminEmail = (process.env.ADMIN_EMAILS ?? "playwright-admin@example.com").split(",")[0].trim().toLowerCase()
const adminPassword = "admin-browser-password"
const runId = randomUUID()
const courierEmail = `courier-${runId}@example.com`
const courierPassword = "courier-browser-password"
const customerEmail = `customer-${runId}@example.com`

test.beforeAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL
  if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL")
  execFileSync(
    "npx",
    [
      "tsx",
      "-e",
      `import bcrypt from "bcrypt";
       import { prisma } from "./config/prisma.js";
       const hash = await bcrypt.hash(${JSON.stringify(adminPassword)}, 10);
       await prisma.user.upsert({
         where: { email: ${JSON.stringify(adminEmail)} },
         update: { password: hash },
         create: { name: "Playwright Admin", email: ${JSON.stringify(adminEmail)}, password: hash },
       });
       await prisma.$disconnect();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    },
  )
})

test.afterAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL
  if (!databaseUrl) return
  execFileSync(
    "npx",
    [
      "tsx",
      "-e",
      `import { prisma } from "./config/prisma.js";
       await prisma.deliveryPartner.deleteMany({ where: { email: ${JSON.stringify(courierEmail)} } });
       await prisma.user.deleteMany({ where: { email: ${JSON.stringify(customerEmail)} } });
       await prisma.$disconnect();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    },
  )
})

test("enforces role guards, provisions couriers, and revokes deactivated courier sessions", async ({ browser }) => {
  const customerContext = await browser.newContext()
  const customerPage = await customerContext.newPage()

  // Unauthenticated route guards
  await customerPage.goto("/delivery")
  await expect(customerPage).toHaveURL(/\/delivery\/login$/)
  await customerPage.goto("/admin")
  await expect(customerPage).toHaveURL(/\/login$/)

  // Customer sign-up and cross-role route denial
  await customerPage.getByRole("button", { name: "Create An Account" }).click()
  await customerPage.getByLabel("Name").fill("Shopper Role Check")
  await customerPage.getByLabel("Email").fill(customerEmail)
  await customerPage.getByLabel("Password").fill("customer-browser-password")
  await customerPage.getByRole("button", { name: "Create Account" }).click()
  await expect(customerPage).toHaveURL(/\/$/)
  // Customer cannot remain on /admin or /delivery
  await customerPage.goto("/admin/delivery-partners")
  await expect(customerPage).toHaveURL(/\/$/)
  await customerPage.goto("/delivery")
  await expect(customerPage).toHaveURL(/\/$/)
  await customerContext.close()

  // Admin signs in and manages couriers
  const adminContext = await browser.newContext()
  const adminPage = await adminContext.newPage()
  await adminPage.goto("/login")
  await adminPage.getByLabel("Email").fill(adminEmail)
  await adminPage.getByLabel("Password").fill(adminPassword)
  await adminPage.getByRole("button", { name: "Login", exact: true }).click()
  await expect(adminPage).toHaveURL(/\/$/)

  // Admin visiting /delivery is redirected to /admin
  await adminPage.goto("/delivery")
  await expect(adminPage).toHaveURL(/\/admin$/)

  await adminPage.goto("/admin/delivery-partners")
  await expect(adminPage.getByRole("heading", { name: "Delivery Partners" })).toBeVisible()

  // Create courier
  await adminPage.getByRole("button", { name: "Add Partner" }).click()
  const dialog = adminPage.getByRole("dialog")
  await dialog.getByLabel("Full Name").fill("Playwright Courier")
  await dialog.getByLabel("Email").fill(courierEmail)
  await dialog.getByLabel("Password").fill(courierPassword)
  await dialog.getByLabel("Phone").fill("+2348000000099")
  await dialog.getByRole("button", { name: "Create Partner" }).click()
  await expect(dialog).toBeHidden()
  await expect(adminPage.getByText(courierEmail)).toBeVisible()

  // Duplicate differently cased email fails with alert
  await adminPage.getByRole("button", { name: "Add Partner" }).click()
  await dialog.getByLabel("Full Name").fill("Duplicate Courier")
  await dialog.getByLabel("Email").fill(courierEmail.toUpperCase())
  await dialog.getByLabel("Password").fill(courierPassword)
  await dialog.getByLabel("Phone").fill("+2348000000099")
  await dialog.getByRole("button", { name: "Create Partner" }).click()
  await expect(dialog.getByRole("alert")).toBeVisible()
  await dialog.getByRole("button", { name: "Close" }).click()

  // Reload confirms persistence
  await adminPage.reload()
  await expect(adminPage.getByText(courierEmail)).toBeVisible()

  // Courier signs in, reloads, and is denied customer/admin routes
  const courierContext = await browser.newContext()
  const courierPage = await courierContext.newPage()
  await courierPage.goto("/delivery")
  await expect(courierPage).toHaveURL(/\/delivery\/login$/)
  await courierPage.getByLabel("Email").fill(courierEmail)
  await courierPage.getByLabel("Password").fill(courierPassword)
  await courierPage.getByRole("button", { name: "Sign In" }).click()
  await expect(courierPage).toHaveURL(/\/delivery$/)
  await expect(courierPage.getByText("Playwright Courier")).toBeVisible()

  await courierPage.reload()
  await expect(courierPage).toHaveURL(/\/delivery$/)
  await expect(courierPage.getByText("Playwright Courier")).toBeVisible()

  await courierPage.goto("/admin/delivery-partners")
  await expect(courierPage).toHaveURL(/\/delivery$/)
  await courierPage.goto("/addresses")
  await expect(courierPage).toHaveURL(/\/delivery$/)

  // Admin deactivates courier -> reload revokes session & fresh login fails
  const card = adminPage.locator("div.bg-white", { hasText: courierEmail })
  await card.getByRole("button", { name: "Deactivate" }).click()
  await expect(card.getByRole("button", { name: "Activate" })).toBeVisible()

  await courierPage.reload()
  await expect(courierPage).toHaveURL(/\/delivery\/login$/)
  await courierPage.getByLabel("Email").fill(courierEmail)
  await courierPage.getByLabel("Password").fill(courierPassword)
  await courierPage.getByRole("button", { name: "Sign In" }).click()
  await expect(courierPage.getByRole("alert")).toBeVisible()

  // Admin reactivates courier -> fresh sign-in works and Sign out clears session
  await card.getByRole("button", { name: "Activate" }).click()
  await expect(card.getByRole("button", { name: "Deactivate" })).toBeVisible()

  await courierPage.getByLabel("Email").fill(courierEmail)
  await courierPage.getByLabel("Password").fill(courierPassword)
  await courierPage.getByRole("button", { name: "Sign In" }).click()
  await expect(courierPage).toHaveURL(/\/delivery$/)
  await courierPage.getByRole("button", { name: "Sign out" }).click()
  await expect(courierPage).toHaveURL(/\/delivery\/login$/)

  await courierContext.close()
  await adminContext.close()
})
