import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test } from "@playwright/test";

const tsxCli = path.resolve("../server/node_modules/tsx/dist/cli.mjs");

const adminEmail = (process.env.ADMIN_EMAILS ?? "playwright-admin@example.com")
  .split(",")[0]
  .trim()
  .toLowerCase();
const adminPassword = "admin-browser-password";
const runId = randomUUID().slice(0, 8);
const customerEmail = `e2e-admin-ops-cust-${runId}@example.com`;
const customerName = `Ops Shopper ${runId}`;
const categorySlug = `e2e-admin-ops-cat-${runId}`;
const oosSku = `E2E-OPS-OOS-${runId}`;
const lowSku = `E2E-OPS-LOW-${runId}`;

let confirmedOrderId = "";
let adminReviewOrderId = "";
let pendingOrderId = "";

test.beforeAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL");

  const output = execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { randomUUID } from "node:crypto";
       import bcrypt from "bcrypt";
       import { prisma } from "./config/prisma.ts";
       (async () => {
         const adminHash = await bcrypt.hash(${JSON.stringify(adminPassword)}, 10);
         await prisma.user.upsert({
           where: { email: ${JSON.stringify(adminEmail)} },
           update: { password: adminHash },
           create: { name: "Playwright Admin", email: ${JSON.stringify(adminEmail)}, password: adminHash },
         });

         const custHash = await bcrypt.hash("customer-ops-password", 10);
         const customer = await prisma.user.create({
           data: {
             name: ${JSON.stringify(customerName)},
             email: ${JSON.stringify(customerEmail)},
             password: custHash,
           },
         });

         const category = await prisma.category.create({
           data: {
             name: ${JSON.stringify(`Ops Cat ${runId}`)},
             slug: ${JSON.stringify(categorySlug)},
             description: "E2E admin ops category",
             image: "https://example.com/cat.png",
           },
         });

         await prisma.product.create({
           data: {
             name: ${JSON.stringify(`E2E OOS Rice ${runId}`)},
             sku: ${JSON.stringify(oosSku)},
             description: "Out of stock test product",
             price: 2500,
             priceKobo: 250000,
             unit: "pack",
             portionUnit: "pack",
             basePortionSize: 1,
             inventoryMode: "PREPACKED",
             image: "https://example.com/rice.png",
             stock: 0,
             isActive: true,
             category: category.name,
             categoryId: category.id,
             inventoryBalance: { create: { onHand: 0, reserved: 0 } },
           },
         });

         await prisma.product.create({
           data: {
             name: ${JSON.stringify(`E2E Low Beans ${runId}`)},
             sku: ${JSON.stringify(lowSku)},
             description: "Low stock test product",
             price: 1800,
             priceKobo: 180000,
             unit: "pack",
             portionUnit: "pack",
             basePortionSize: 1,
             inventoryMode: "PREPACKED",
             image: "https://example.com/beans.png",
             stock: 3,
             isActive: true,
             category: category.name,
             categoryId: category.id,
             inventoryBalance: { create: { onHand: 3, reserved: 0 } },
           },
         });

         const baseTime = Date.now() + 120_000;
         const address = {
           label: "Home",
           address: "22 Adeola Odeku",
           city: "Lagos",
           state: "Lagos",
           zip: "100001",
           lat: null,
           lng: null,
         };

         const makeOrder = async (paymentStatus: "PAID" | "PENDING", fulfillmentStatus: "CONFIRMED" | "ADMIN_REVIEW" | "AWAITING_PAYMENT", totalKobo: number, offsetMs: number) => {
           const createdAt = new Date(baseTime + offsetMs);
           return prisma.order.create({
             data: {
               userId: customer.id,
               shippingAddress: address,
               currency: "NGN",
               paymentMethod: "card",
               subtotalKobo: totalKobo - 50000,
               deliveryFeeKobo: 50000,
               taxKobo: 0,
               totalKobo,
               paymentStatus,
               fulfillmentStatus,
               idempotencyKey: randomUUID(),
               requestFingerprint: randomUUID(),
               retryExpiresAt: new Date(createdAt.getTime() + 86400000),
               paidAt: paymentStatus === "PAID" ? createdAt : null,
               createdAt,
               statusHistory: [
                 {
                   paymentStatus,
                   fulfillmentStatus,
                   note: "Seeded for E2E admin operations",
                   timestamp: createdAt.toISOString(),
                 },
               ],
             },
           });
         };

         const pendingOrder = await makeOrder("PENDING", "AWAITING_PAYMENT", 195000, 1000);
         const adminReviewOrder = await makeOrder("PAID", "ADMIN_REVIEW", 325000, 2000);
         const confirmedOrder = await makeOrder("PAID", "CONFIRMED", 475000, 3000);

         console.log("CONFIRMED_ORDER_ID=" + confirmedOrder.id);
         console.log("ADMIN_REVIEW_ORDER_ID=" + adminReviewOrder.id);
         console.log("PENDING_ORDER_ID=" + pendingOrder.id);
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: "utf8",
    },
  );

  const confirmedMatch = output.match(/CONFIRMED_ORDER_ID=([^\s]+)/);
  const reviewMatch = output.match(/ADMIN_REVIEW_ORDER_ID=([^\s]+)/);
  const pendingMatch = output.match(/PENDING_ORDER_ID=([^\s]+)/);
  if (!confirmedMatch || !reviewMatch || !pendingMatch) {
    throw new Error(`Failed to seed orders: ${output}`);
  }
  confirmedOrderId = confirmedMatch[1];
  adminReviewOrderId = reviewMatch[1];
  pendingOrderId = pendingMatch[1];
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
         const orderIds = ${JSON.stringify([confirmedOrderId, adminReviewOrderId, pendingOrderId].filter(Boolean))};
         if (orderIds.length > 0) {
           await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
         }
         await prisma.product.deleteMany({ where: { sku: { in: [${JSON.stringify(oosSku)}, ${JSON.stringify(lowSku)}] } } });
         await prisma.category.deleteMany({ where: { slug: ${JSON.stringify(categorySlug)} } });
         await prisma.user.deleteMany({ where: { email: ${JSON.stringify(customerEmail)} } });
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

test("E05-REQ-05: admin views live NGN dashboard metrics and filters the order queue", async ({
  page,
}) => {
  // 1. Login as admin
  await page.goto("/login");
  await page.getByLabel("Email").fill(adminEmail);
  await page.getByLabel("Password").fill(adminPassword);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);

  // 2. Open /admin and verify live metric cards + recent NGN orders
  await page.goto("/admin");
  await expect(page.getByText("Total Orders")).toBeVisible();
  await expect(page.getByText("Total Users")).toBeVisible();
  await expect(page.getByText("Total Products")).toBeVisible();
  await expect(page.getByText("Out of Stock")).toBeVisible();
  await expect(page.getByText("Low Stock")).toBeVisible();
  await expect(page.getByText("Payment Exceptions")).toBeVisible();

  const confirmedCode = `#${confirmedOrderId.slice(-8).toUpperCase()}`;
  const reviewCode = `#${adminReviewOrderId.slice(-8).toUpperCase()}`;
  const pendingCode = `#${pendingOrderId.slice(-8).toUpperCase()}`;

  const confirmedRow = page.locator("tr", { hasText: confirmedCode });
  await expect(confirmedRow).toBeVisible();
  await expect(confirmedRow).toContainText(customerName);
  await expect(confirmedRow).toContainText("₦4,750");
  await expect(confirmedRow).toContainText("Confirmed");

  const reviewRow = page.locator("tr", { hasText: reviewCode });
  await expect(reviewRow).toBeVisible();
  await expect(reviewRow).toContainText("₦3,250");
  await expect(reviewRow).toContainText("Admin Review");

  const pendingRow = page.locator("tr", { hasText: pendingCode });
  await expect(pendingRow).toBeVisible();
  await expect(pendingRow).toContainText("₦1,950");
  await expect(pendingRow).toContainText("Awaiting Payment");

  // Ensure no legacy $ currency formatting appears in the recent orders table
  await expect(page.locator("table")).not.toContainText("$");

  // 3. Navigate to /admin/orders and test fulfillment + payment status filters
  await page.getByRole("link", { name: /View All/i }).click();
  await expect(page).toHaveURL(/\/admin\/orders$/);
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();

  const fulfillmentSelect = page.getByLabel("Filter by fulfillment status");
  const paymentSelect = page.getByLabel("Filter by payment status");

  await expect(page.locator("tr", { hasText: confirmedCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: reviewCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: pendingCode })).toBeVisible();

  // Filter by fulfillmentStatus = CONFIRMED
  await fulfillmentSelect.selectOption("CONFIRMED");
  await expect(page.locator("tr", { hasText: confirmedCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: reviewCode })).toHaveCount(0);
  await expect(page.locator("tr", { hasText: pendingCode })).toHaveCount(0);

  // Filter by fulfillmentStatus = ADMIN_REVIEW & paymentStatus = PAID
  await fulfillmentSelect.selectOption("ADMIN_REVIEW");
  await paymentSelect.selectOption("PAID");
  const filteredReviewRow = page.locator("tr", { hasText: reviewCode });
  await expect(filteredReviewRow).toBeVisible();
  await expect(filteredReviewRow.getByRole("button", { name: "Confirm" })).toBeVisible();
  await expect(page.locator("tr", { hasText: confirmedCode })).toHaveCount(0);
  await expect(page.locator("tr", { hasText: pendingCode })).toHaveCount(0);

  // Filter by paymentStatus = PENDING only
  await fulfillmentSelect.selectOption("");
  await paymentSelect.selectOption("PENDING");
  await expect(page.locator("tr", { hasText: pendingCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: confirmedCode })).toHaveCount(0);
  await expect(page.locator("tr", { hasText: reviewCode })).toHaveCount(0);

  // Clear filters restores all 3 seeded orders
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator("tr", { hasText: confirmedCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: reviewCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: pendingCode })).toBeVisible();
});
