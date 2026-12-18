import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test } from "@playwright/test";

const tsxCli = path.resolve("../server/node_modules/tsx/dist/cli.mjs");
const apiBase = "http://127.0.0.1:17000/api";

const adminEmail = (process.env.ADMIN_EMAILS ?? "playwright-admin@example.com")
  .split(",")[0]
  .trim()
  .toLowerCase();
const adminPassword = "admin-browser-password";
const runId = randomUUID().slice(0, 8);
const shopperEmail = `e2e-delivery-shopper-${runId}@example.com`;
const shopperPassword = "shopper-delivery-password";
const categorySlug = `e2e-delivery-cat-${runId}`;
const productName = `E2E Delivery Yam ${runId}`;
const productSku = `E2E-DEL-YAM-${runId}`;

let seededProductId = "";

test.beforeAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL");

  const output = execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import bcrypt from "bcrypt";
       import { prisma } from "./config/prisma.ts";
       (async () => {
         const hash = await bcrypt.hash(${JSON.stringify(adminPassword)}, 10);
         await prisma.user.upsert({
           where: { email: ${JSON.stringify(adminEmail)} },
           update: { password: hash },
           create: { name: "Playwright Admin", email: ${JSON.stringify(adminEmail)}, password: hash },
         });
         await prisma.deliverySettings.upsert({
           where: { id: "default" },
           create: { id: "default", flatFeeKobo: 0, freeDeliveryThresholdKobo: null, updatedByUserId: null },
           update: { flatFeeKobo: 0, freeDeliveryThresholdKobo: null, updatedByUserId: null },
         });
         const category = await prisma.category.upsert({
           where: { slug: ${JSON.stringify(categorySlug)} },
           update: {},
           create: {
             name: ${JSON.stringify(`Delivery Cat ${runId}`)},
             slug: ${JSON.stringify(categorySlug)},
             description: "E2E delivery pricing category",
             image: "https://example.com/cat.png",
           },
         });
         const product = await prisma.product.create({
           data: {
             name: ${JSON.stringify(productName)},
             sku: ${JSON.stringify(productSku)},
             description: "E2E delivery pricing test product",
             price: 5000,
             priceKobo: 500000,
             unit: "pack",
             portionUnit: "kg",
             basePortionSize: 2,
             inventoryMode: "PREPACKED",
             image: "https://example.com/yam.png",
             stock: 50,
             isActive: true,
             category: category.name,
             categoryId: category.id,
             inventoryBalance: { create: { onHand: 50, reserved: 0 } },
           },
         });
         console.log("SEEDED_PRODUCT_ID=" + product.id);
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: "utf8",
    },
  );

  const match = output.match(/SEEDED_PRODUCT_ID=([^\s]+)/);
  if (!match) throw new Error(`Failed to seed product: ${output}`);
  seededProductId = match[1];
});

test.afterAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) return;
  execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       (async () => {
         await prisma.deliverySettings.upsert({
           where: { id: "default" },
           create: { id: "default", flatFeeKobo: 0, freeDeliveryThresholdKobo: null, updatedByUserId: null },
           update: { flatFeeKobo: 0, freeDeliveryThresholdKobo: null, updatedByUserId: null },
         });
         await prisma.product.deleteMany({ where: { sku: ${JSON.stringify(productSku)} } });
         await prisma.category.deleteMany({ where: { slug: ${JSON.stringify(categorySlug)} } });
         await prisma.user.deleteMany({ where: { email: ${JSON.stringify(shopperEmail)} } });
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    },
  );
});

test("E03-REQ-16 & E03-REQ-17: admin validates, previews, saves delivery settings and checkout reflects fee and threshold", async ({
  page,
  browser,
}) => {
  // 1. Admin logs in and navigates to Delivery Settings via sidebar
  await page.goto("/login");
  await page.getByLabel("Email").fill(adminEmail);
  await page.getByLabel("Password").fill(adminPassword);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/admin");
  await page.getByRole("link", { name: "Delivery Settings" }).click();
  await expect(page).toHaveURL(/\/admin\/delivery-settings$/);
  await expect(page.getByRole("heading", { name: "Delivery Settings" })).toBeVisible();

  const feeInput = page.getByLabel(/Flat delivery fee/i);
  const thresholdToggle = page.getByLabel(/Enable free-delivery threshold/i);
  const preview = page.getByTestId("delivery-settings-preview");
  const saveButton = page.getByRole("button", { name: "Save Settings" });

  // 2. Verify initial ₦0 default state
  await expect(feeInput).toHaveValue("0");
  await expect(thresholdToggle).not.toBeChecked();
  await expect(preview).toHaveText("Delivery is currently free for all orders.");

  // 3. Validate invalid inputs: negative fee, >2 decimals, threshold <= 0 when enabled
  await feeInput.fill("-100");
  await saveButton.click();
  await expect(page.getByRole("alert")).toContainText("non-negative NGN amount");

  await feeInput.fill("1500.123");
  await saveButton.click();
  await expect(page.getByRole("alert")).toContainText("up to 2 decimal places");

  await feeInput.fill("1500");
  await thresholdToggle.check();
  const thresholdInput = page.getByLabel(/Minimum subtotal for free delivery/i);
  await thresholdInput.fill("0");
  await saveButton.click();
  await expect(page.getByRole("alert")).toContainText("greater than ₦0");

  // 4. Enter valid NGN fee + threshold and verify live preview
  await thresholdInput.fill("20000");
  await expect(preview).toHaveText(
    "Shoppers pay ₦1,500 for delivery, or Free on orders of ₦20,000 or more.",
  );

  // 5. Save and verify inline confirmation copy
  await saveButton.click();
  await expect(page.getByRole("status")).toContainText(
    "Delivery settings saved. Changes apply to new checkouts only",
  );

  // 6. Reload and confirm persistence
  await page.reload();
  await expect(feeInput).toHaveValue("1500");
  await expect(thresholdToggle).toBeChecked();
  await expect(page.getByLabel(/Minimum subtotal for free delivery/i)).toHaveValue("20000");
  await expect(preview).toHaveText(
    "Shoppers pay ₦1,500 for delivery, or Free on orders of ₦20,000 or more.",
  );

  // 7. Shopper opens checkout below and at threshold in a separate context
  const registerRes = await fetch(`${apiBase}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Delivery E2E Shopper",
      email: shopperEmail,
      password: shopperPassword,
    }),
  });
  expect(registerRes.status).toBe(201);

  const shopperContext = await browser.newContext();
  const shopperPage = await shopperContext.newPage();
  try {
    await shopperPage.goto("/login");
    await shopperPage.getByLabel("Email").fill(shopperEmail);
    await shopperPage.getByLabel("Password").fill(shopperPassword);
    await shopperPage.getByRole("button", { name: "Login", exact: true }).click();
    await expect(shopperPage).toHaveURL(/\/$/);

    // Add 1 portion (₦5,000 < ₦20,000 threshold) -> should show ₦1,500 delivery fee and ₦6,500 total
    await shopperPage.goto(`/products/${seededProductId}`);
    await shopperPage.getByRole("button", { name: /Add to Cart/i }).click();
    await shopperPage.goto("/checkout");

    await expect(shopperPage.getByText("Order Summary")).toBeVisible();
    await expect(shopperPage.getByText("₦1,500")).toBeVisible();
    await expect(shopperPage.getByText("₦6,500")).toBeVisible();
    await expect(shopperPage.getByText("Add ₦15,000 more for free delivery")).toBeVisible();

    // Increase cart to 4 portions (₦20,000 >= ₦20,000 threshold) -> Free delivery
    await shopperPage.goto(`/products/${seededProductId}`);
    const increaseBtn = shopperPage.getByRole("button", { name: "Increase portions" });
    for (let i = 0; i < 3; i += 1) {
      await increaseBtn.click();
    }
    await shopperPage.goto("/checkout");

    await expect(shopperPage.getByText("You unlocked free delivery!")).toBeVisible();
    await expect(shopperPage.getByText("₦20,000").first()).toBeVisible();
  } finally {
    await shopperContext.close();
  }

  // 8. Reset to ₦0 default and persist
  await page.getByRole("button", { name: "Reset to ₦0 default" }).click();
  await expect(feeInput).toHaveValue("0");
  await expect(thresholdToggle).not.toBeChecked();
  await expect(preview).toHaveText("Delivery is currently free for all orders.");

  await saveButton.click();
  await expect(page.getByRole("status")).toContainText("Delivery settings saved.");

  await page.reload();
  await expect(feeInput).toHaveValue("0");
  await expect(thresholdToggle).not.toBeChecked();
});
