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
const inactiveOosSku = `E2E-OPS-INACT-${runId}`;
const dupAttemptRef1 = `E2E-PAY-DUP-1-${runId}`;
const dupAttemptRef2 = `E2E-PAY-DUP-2-${runId}`;
const cancelledAttemptRef = `E2E-PAY-CANC-${runId}`;

let confirmedOrderId = "";
let adminReviewOrderId = "";
let paidCancelledOrderId = "";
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

         await prisma.product.create({
           data: {
             name: ${JSON.stringify(`E2E Inactive OOS Yam ${runId}`)},
             sku: ${JSON.stringify(inactiveOosSku)},
             description: "Inactive out of stock test product",
             price: 2200,
             priceKobo: 220000,
             unit: "pack",
             portionUnit: "pack",
             basePortionSize: 1,
             inventoryMode: "PREPACKED",
             image: "https://example.com/yam.png",
             stock: 0,
             isActive: false,
             category: category.name,
             categoryId: category.id,
             inventoryBalance: { create: { onHand: 0, reserved: 0 } },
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

         const makeOrder = async (
           paymentStatus: "PAID" | "PENDING",
           fulfillmentStatus: "CONFIRMED" | "ADMIN_REVIEW" | "AWAITING_PAYMENT" | "CANCELLED",
           totalKobo: number,
           offsetMs: number,
           extra?: {
             adminReviewReason?: string | null;
             paymentAttempts?: Array<{
               reference: string;
               amountKobo: number;
               status: "SUCCEEDED" | "FAILED";
               providerStatus?: string | null;
               failureReason?: string | null;
               createdAtOffsetMs?: number;
             }>;
           },
         ) => {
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
               adminReviewReason: extra?.adminReviewReason ?? null,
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
               ...(extra?.paymentAttempts && extra.paymentAttempts.length > 0
                 ? {
                     paymentAttempts: {
                       create: extra.paymentAttempts.map((a) => ({
                         idempotencyKey: randomUUID(),
                         requestFingerprint: randomUUID(),
                         provider: "PAYSTACK",
                         reference: a.reference,
                         amountKobo: a.amountKobo,
                         currency: "NGN",
                         status: a.status,
                         providerStatus: a.providerStatus ?? null,
                         failureReason: a.failureReason ?? null,
                         reconcileUntil: new Date(createdAt.getTime() + 86400000),
                         verifiedAt: a.status === "SUCCEEDED" ? createdAt : null,
                         createdAt: new Date(createdAt.getTime() + (a.createdAtOffsetMs ?? 0)),
                       })),
                     },
                   }
                 : {}),
             },
           });
         };

         const pendingOrder = await makeOrder("PENDING", "AWAITING_PAYMENT", 195000, 1000);
         const paidCancelledOrder = await makeOrder("PAID", "CANCELLED", 285000, 1500, {
           adminReviewReason: null,
           paymentAttempts: [
             {
               reference: ${JSON.stringify(cancelledAttemptRef)},
               amountKobo: 285000,
               status: "SUCCEEDED",
               providerStatus: "success",
             },
           ],
         });
         const adminReviewOrder = await makeOrder("PAID", "ADMIN_REVIEW", 325000, 2000, {
           adminReviewReason: "DUPLICATE_PAYMENT_ATTEMPT",
           paymentAttempts: [
             {
               reference: ${JSON.stringify(dupAttemptRef1)},
               amountKobo: 325000,
               status: "FAILED",
               providerStatus: "failed",
               failureReason: "Declined by bank",
               createdAtOffsetMs: 100,
             },
             {
               reference: ${JSON.stringify(dupAttemptRef2)},
               amountKobo: 325000,
               status: "SUCCEEDED",
               providerStatus: "success",
               createdAtOffsetMs: 200,
             },
           ],
         });
         const confirmedOrder = await makeOrder("PAID", "CONFIRMED", 475000, 3000);

         console.log("CONFIRMED_ORDER_ID=" + confirmedOrder.id);
         console.log("ADMIN_REVIEW_ORDER_ID=" + adminReviewOrder.id);
         console.log("PAID_CANCELLED_ORDER_ID=" + paidCancelledOrder.id);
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
  const cancelledMatch = output.match(/PAID_CANCELLED_ORDER_ID=([^\s]+)/);
  const pendingMatch = output.match(/PENDING_ORDER_ID=([^\s]+)/);
  if (!confirmedMatch || !reviewMatch || !cancelledMatch || !pendingMatch) {
    throw new Error(`Failed to seed orders: ${output}`);
  }
  confirmedOrderId = confirmedMatch[1];
  adminReviewOrderId = reviewMatch[1];
  paidCancelledOrderId = cancelledMatch[1];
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
         const orderIds = ${JSON.stringify([confirmedOrderId, adminReviewOrderId, paidCancelledOrderId, pendingOrderId].filter(Boolean))};
         if (orderIds.length > 0) {
           await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
         }
         await prisma.product.deleteMany({ where: { sku: { in: [${JSON.stringify(oosSku)}, ${JSON.stringify(lowSku)}, ${JSON.stringify(inactiveOosSku)}] } } });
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

test("E05-REQ-10: admin reviews stock warnings and payment exceptions across /admin, /admin/products, and /admin/orders", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(adminEmail);
  await page.getByLabel("Password").fill(adminPassword);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);

  const oosName = `E2E OOS Rice ${runId}`;
  const lowName = `E2E Low Beans ${runId}`;
  const inactiveOosName = `E2E Inactive OOS Yam ${runId}`;
  const confirmedCode = `#${confirmedOrderId.slice(-8).toUpperCase()}`;
  const reviewCode = `#${adminReviewOrderId.slice(-8).toUpperCase()}`;
  const cancelledCode = `#${paidCancelledOrderId.slice(-8).toUpperCase()}`;
  const pendingCode = `#${pendingOrderId.slice(-8).toUpperCase()}`;

  // 1. Verify /admin summary sections
  await page.goto("/admin");
  const stockSection = page.getByRole("region", { name: "Stock Warnings" });
  await expect(stockSection).toBeVisible();
  await expect(stockSection).toContainText(oosName);
  await expect(stockSection).toContainText(lowName);
  await expect(stockSection).not.toContainText(inactiveOosName);

  const exceptionsSection = page.getByRole("region", { name: "Payment Exception Queue" });
  await expect(exceptionsSection).toBeVisible();
  await expect(exceptionsSection).toContainText(reviewCode);
  await expect(exceptionsSection).toContainText("Duplicate Payment Attempt");
  await expect(exceptionsSection).toContainText(cancelledCode);
  await expect(exceptionsSection).toContainText("Paid After Cancellation (Refund Review)");
  await expect(exceptionsSection).not.toContainText(confirmedCode);

  // 2. Navigate via Manage Stock -> /admin/products?stock=warnings
  await stockSection.getByRole("link", { name: /Manage Stock/i }).click();
  await expect(page).toHaveURL(/\/admin\/products\?stock=warnings$/);

  const oosRow = page.locator("tr", { hasText: oosName });
  const lowRow = page.locator("tr", { hasText: lowName });
  await expect(oosRow).toBeVisible();
  await expect(oosRow).toHaveAttribute("data-warning-level", "OUT_OF_STOCK");
  await expect(oosRow).toContainText("Out of stock");

  await expect(lowRow).toBeVisible();
  await expect(lowRow).toHaveAttribute("data-warning-level", "LOW_STOCK");
  await expect(lowRow).toContainText("Low stock");

  // Inactive OOS product must not appear in stock warnings filter
  await expect(page.locator("tr", { hasText: inactiveOosName })).toHaveCount(0);

  // Filter to Out of Stock only
  await page.getByRole("button", { name: /^Out of Stock \(/ }).click();
  await expect(page).toHaveURL(/\/admin\/products\?stock=out$/);
  await expect(oosRow).toBeVisible();
  await expect(lowRow).toHaveCount(0);

  // Filter to Low Stock only
  await page.getByRole("button", { name: /^Low Stock \(/ }).click();
  await expect(page).toHaveURL(/\/admin\/products\?stock=low$/);
  await expect(lowRow).toBeVisible();
  await expect(oosRow).toHaveCount(0);

  // Switch to All Products and confirm inactive product is visible without warning highlight
  await page.getByRole("button", { name: /^All Products \(/ }).click();
  const inactiveRow = page.locator("tr", { hasText: inactiveOosName });
  await expect(inactiveRow).toBeVisible();
  await expect(inactiveRow).toHaveAttribute("data-warning-level", "NONE");
  await expect(inactiveRow).toContainText("Inactive");
  await expect(inactiveRow).not.toContainText("Out of stock");

  // 3. Navigate via /admin -> Review Queue -> /admin/orders?queue=exceptions
  await page.goto("/admin");
  await page
    .getByRole("region", { name: "Payment Exception Queue" })
    .getByRole("link", { name: /Review Queue/i })
    .click();
  await expect(page).toHaveURL(/\/admin\/orders\?queue=exceptions$/);

  const reviewExRow = page.locator("tr", { hasText: reviewCode });
  await expect(reviewExRow).toBeVisible();
  await expect(reviewExRow).toContainText("Duplicate Payment Attempt");
  await expect(reviewExRow).toContainText(dupAttemptRef1);
  await expect(reviewExRow).toContainText(dupAttemptRef2);
  await expect(reviewExRow).toContainText("Declined by bank");

  const cancelledExRow = page.locator("tr", { hasText: cancelledCode });
  await expect(cancelledExRow).toBeVisible();
  await expect(cancelledExRow).toContainText("Paid After Cancellation (Refund Review)");
  await expect(cancelledExRow).toContainText(cancelledAttemptRef);

  await expect(page.locator("tr", { hasText: confirmedCode })).toHaveCount(0);
  await expect(page.locator("tr", { hasText: pendingCode })).toHaveCount(0);

  // Clear filters restores normal orders; Payment Exceptions button re-applies exceptions queue
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/admin\/orders$/);
  await expect(page.locator("tr", { hasText: confirmedCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: pendingCode })).toBeVisible();

  await page.getByRole("button", { name: "Payment Exceptions" }).click();
  await expect(page).toHaveURL(/\/admin\/orders\?queue=exceptions$/);
  await expect(page.locator("tr", { hasText: reviewCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: cancelledCode })).toBeVisible();
  await expect(page.locator("tr", { hasText: confirmedCode })).toHaveCount(0);
});
