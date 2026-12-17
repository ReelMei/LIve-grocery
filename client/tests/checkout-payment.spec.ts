import { execFile, execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const execFileAsync = promisify(execFile);

const tsxCli = path.resolve("../server/node_modules/tsx/dist/cli.mjs");
const apiBase = "http://127.0.0.1:17000/api";
const paystackSecret = process.env.PAYSTACK_SECRET_KEY ?? "sk_test_playwright_checkout_secret";
const runId = randomUUID().slice(0, 8);
const shopperEmail = `e2e-checkout-${runId}@example.com`;
const shopperRetryEmail = `e2e-retry-${runId}@example.com`;
const shopperLateEmail = `e2e-late-${runId}@example.com`;
const shopperPassword = "e2e-checkout-password";
const productName = `E2E Tomatoes ${runId}`;
const productSku = `E2E-TOM-${runId}`;
const limitedProductName = `E2E Limited Honey ${runId}`;
const limitedProductSku = `E2E-HON-${runId}`;

let paystackServer: Server;
const initializedTransactions = new Map<
  string,
  { amount: number; callbackUrl: string; reference: string }
>();
const verifyOverrides = new Map<
  string,
  { status: string; amount?: number; gateway_response?: string }
>();

let seededProductId = "";
let limitedProductId = "";

test.beforeAll(async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL");

  // Start local Paystack mock server on 127.0.0.1:17099
  paystackServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "";
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8");

    if (req.method === "POST" && url === "/transaction/initialize") {
      const body = JSON.parse(raw) as {
        reference: string;
        amount: number;
        callback_url: string;
      };
      initializedTransactions.set(body.reference, {
        reference: body.reference,
        amount: body.amount,
        callbackUrl: body.callback_url,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: true,
          message: "Authorization URL created",
          data: {
            authorization_url: `http://127.0.0.1:17099/pay/${encodeURIComponent(body.reference)}`,
            access_code: `acc_${body.reference}`,
            reference: body.reference,
          },
        }),
      );
      return;
    }

    if (req.method === "GET" && url.startsWith("/pay/")) {
      const reference = decodeURIComponent(url.slice("/pay/".length));
      const tx = initializedTransactions.get(reference);
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html>
        <html>
          <body>
            <h1>Mock Paystack Hosted Checkout</h1>
            <p data-testid="paystack-ref">${reference}</p>
            <a id="return-link" href="${tx?.callbackUrl ?? "/"}">Return to Live Grocery</a>
          </body>
        </html>`);
      return;
    }

    if (req.method === "GET" && url.startsWith("/transaction/verify/")) {
      const reference = decodeURIComponent(url.slice("/transaction/verify/".length));
      const tx = initializedTransactions.get(reference);
      const override = verifyOverrides.get(reference);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: true,
          message: "Verification successful",
          data: {
            status: override?.status ?? "success",
            reference,
            amount: override?.amount ?? tx?.amount ?? 0,
            currency: "NGN",
            gateway_response: override?.gateway_response ?? "Successful",
            paid_at: new Date().toISOString(),
          },
        }),
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: false, message: "Not found" }));
  });

  paystackServer.listen(17099, "127.0.0.1");
  await once(paystackServer, "listening");

  // Seed active stocked products in DB
  const output = execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       (async () => {
         const product = await prisma.product.create({
           data: {
             sku: ${JSON.stringify(productSku)},
             name: ${JSON.stringify(productName)},
             description: "Fresh farm tomatoes",
             price: 2500,
             priceKobo: 250000,
             image: "/uploads/test.png",
             category: "vegetables",
             inventoryMode: "PREPACKED",
             basePortionSize: 1,
             portionUnit: "basket",
             unit: "1 basket",
             stock: 10,
             isActive: true,
             inventoryBalance: { create: { onHand: 10, reserved: 0 } },
           },
         });
         const limited = await prisma.product.create({
           data: {
             sku: ${JSON.stringify(limitedProductSku)},
             name: ${JSON.stringify(limitedProductName)},
             description: "Limited batch honey",
             price: 3000,
             priceKobo: 300000,
             image: "/uploads/test.png",
             category: "groceries",
             inventoryMode: "PREPACKED",
             basePortionSize: 1,
             portionUnit: "jar",
             unit: "1 jar",
             stock: 1,
             isActive: true,
             inventoryBalance: { create: { onHand: 1, reserved: 0 } },
           },
         });
         console.log("PRODUCT_ID:" + product.id);
         console.log("LIMITED_ID:" + limited.id);
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: "utf8",
    },
  );
  const match = output.match(/PRODUCT_ID:([0-9a-f-]+)/i);
  const limitedMatch = output.match(/LIMITED_ID:([0-9a-f-]+)/i);
  if (!match || !limitedMatch) throw new Error(`Failed to seed products: ${output}`);
  seededProductId = match[1];
  limitedProductId = limitedMatch[1];
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => paystackServer?.close(() => resolve()));
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) return;

  execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       (async () => {
         const emails = ${JSON.stringify([shopperEmail, shopperRetryEmail, shopperLateEmail])};
         const users = await prisma.user.findMany({ where: { email: { in: emails } } });
         if (users.length > 0) {
           const userIds = users.map((u) => u.id);
           await prisma.order.deleteMany({ where: { userId: { in: userIds } } });
           await prisma.user.deleteMany({ where: { id: { in: userIds } } });
         }
         await prisma.product.deleteMany({
           where: { sku: { in: ${JSON.stringify([productSku, limitedProductSku])} } },
         });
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

test("E03-REQ-07: shopper completes 2-step NGN checkout, redirects to Paystack, verifies via webhook, and sees Paid order", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const databaseUrl = process.env.TEST_DATABASE_URL!;

  // 1. Register a new shopper
  await page.goto("/login");
  await page.getByRole("button", { name: "Create An Account" }).click();
  await page.getByLabel("Name").fill("Amaka E2E");
  await page.getByLabel("Email").fill(shopperEmail);
  await page.getByLabel("Password").fill(shopperPassword);
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page).toHaveURL(/\/$/);

  // 2. Open seeded product and add 2 portions to cart
  await page.goto(`/products/${seededProductId}`);
  await expect(page.getByRole("heading", { name: productName })).toBeVisible();
  await page.getByRole("button", { name: "Add to Cart" }).click();

  const cart = page.getByRole("complementary", { name: "Shopping Cart" });
  await expect(cart).toBeVisible();
  await cart.getByRole("button", { name: `Increase portions for ${productName}` }).click();
  await expect(cart.getByTestId("cart-subtotal")).toHaveText("₦5,000");

  // 3. Proceed to 2-step /checkout (no saved addresses yet -> inline form opens automatically)
  await cart.getByRole("button", { name: /proceed to checkout|checkout/i }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  // Verify no Tax / VAT row in Order Summary
  await expect(page.getByText(/^Tax$|^VAT$/i)).toHaveCount(0);

  // Fill inline address with Save for future orders + Set as default
  await page.getByLabel("Label").fill("Home");
  await page.getByLabel("Street address").fill("14 Admiralty Way, Lekki");
  await page.getByLabel("City").fill("Lagos");
  await page.getByLabel("State").fill("Lagos");
  await page.getByLabel("Postal / Zip code").fill("106104");
  await page.getByLabel("Set as my default delivery address").check();

  await page.getByRole("button", { name: /Continue to Review & Pay/i }).click();
  await expect(page.getByRole("heading", { name: /Review & Pay/i })).toBeVisible();
  await expect(page.getByText("New · Will save")).toBeVisible();
  await expect(page.getByText("14 Admiralty Way, Lekki")).toBeVisible();

  // 4. Click Pay with Paystack -> redirects to mock Paystack hosted checkout
  await page.getByRole("button", { name: /Pay ₦5,000 with Paystack/i }).click();
  await expect(page).toHaveURL(/http:\/\/127\.0\.0\.1:17099\/pay\//, { timeout: 15_000 });
  const reference = (await page.getByTestId("paystack-ref").textContent())!.trim();
  expect(reference).toMatch(/^lg_/);

  // 5. Return to /checkout/return?orderId=<id>
  await page.locator("#return-link").click();
  await expect(page).toHaveURL(/\/checkout\/return\?orderId=/);
  await expect(page.getByText("Verifying Payment")).toBeVisible();

  const returnUrl = new URL(page.url());
  const orderId = returnUrl.searchParams.get("orderId")!;
  expect(orderId).toBeTruthy();

  // Verify cart was cleared on redirect
  const cartRaw = await page.evaluate(() => localStorage.getItem("app_cart"));
  expect(JSON.parse(cartRaw || "[]")).toHaveLength(0);

  // 6. Send signed Paystack webhook and run verifyAndConfirmPaystackEvent
  const tx = initializedTransactions.get(reference)!;
  const eventKey = `e2e_evt_${randomUUID()}`;
  const webhookBody = JSON.stringify({
    event: "charge.success",
    data: { id: eventKey, reference, amount: tx.amount, currency: "NGN" },
  });
  const signature = createHmac("sha512", paystackSecret)
    .update(Buffer.from(webhookBody, "utf8"))
    .digest("hex");

  const hookRes = await fetch(`${apiBase}/payments/paystack/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": signature,
    },
    body: webhookBody,
  });
  expect(hookRes.status).toBe(200);

  // Run worker verification deterministically (async so local paystackServer event loop stays responsive)
  await execFileAsync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       import { verifyAndConfirmPaystackEvent } from "./services/paymentConfirmationService.ts";
       (async () => {
         const evt = await prisma.paymentEvent.findFirstOrThrow({
           where: { providerEventKey: ${JSON.stringify(eventKey)} },
         });
         const result = await verifyAndConfirmPaystackEvent(evt.id);
         if (result.outcome !== "CONFIRMED") {
           throw new Error("Expected CONFIRMED, got " + JSON.stringify(result));
         }
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        PAYSTACK_BASE_URL: "http://127.0.0.1:17099",
        PAYSTACK_SECRET_KEY: paystackSecret,
      },
    },
  );

  // 7. Polling on /checkout/return transitions to Payment Confirmed automatically!
  await expect(page.getByText("Payment Confirmed")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("₦5,000").first()).toBeVisible();

  // 8. Click View Order -> /orders/:id shows NGN total, no Tax/VAT row, Confirmed status
  await page.getByRole("link", { name: "View Order" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
  await expect(page.getByText("Paid · Confirmed")).toBeVisible();
  await expect(page.getByTestId("order-detail-total")).toHaveText("₦5,000");
  await expect(page.getByText(/^Tax$|^VAT$/i)).toHaveCount(0);

  // 9. Go to /orders -> order appears in My Orders list
  await page.getByRole("button", { name: /Back to Orders/i }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByText(`Order #${orderId.slice(-8).toUpperCase()}`)).toBeVisible();
  await expect(page.getByText("Paid · Confirmed")).toBeVisible();
});

test("E03-REQ-10: shopper retries an expired payment on the same order and completes payment", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const databaseUrl = process.env.TEST_DATABASE_URL!;

  // 1. Register shopper and checkout 1 portion of seededProductId
  await page.goto("/login");
  await page.getByRole("button", { name: "Create An Account" }).click();
  await page.getByLabel("Name").fill("Amaka Retry");
  await page.getByLabel("Email").fill(shopperRetryEmail);
  await page.getByLabel("Password").fill(shopperPassword);
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto(`/products/${seededProductId}`);
  await page.getByRole("button", { name: "Add to Cart" }).click();
  const cart = page.getByRole("complementary", { name: "Shopping Cart" });
  await cart.getByRole("button", { name: /proceed to checkout|checkout/i }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  await page.getByLabel("Label").fill("Home");
  await page.getByLabel("Street address").fill("22 Adeola Odeku, VI");
  await page.getByLabel("City").fill("Lagos");
  await page.getByLabel("State").fill("Lagos");
  await page.getByLabel("Postal / Zip code").fill("106104");
  await page.getByRole("button", { name: /Continue to Review & Pay/i }).click();
  await page.getByRole("button", { name: /Pay ₦2,500 with Paystack/i }).click();

  await expect(page).toHaveURL(/http:\/\/127\.0\.0\.1:17099\/pay\//, { timeout: 15_000 });
  const firstRef = (await page.getByTestId("paystack-ref").textContent())!.trim();

  await page.locator("#return-link").click();
  await expect(page).toHaveURL(/\/checkout\/return\?orderId=/);
  const orderId = new URL(page.url()).searchParams.get("orderId")!;

  // 2. Mark first attempt abandoned and expire hold via recovery service
  verifyOverrides.set(firstRef, { status: "abandoned", gateway_response: "Abandoned" });
  await execFileAsync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       import { processReservationExpiryCheck } from "./services/reservationRecoveryService.ts";
       (async () => {
         const attempt = await prisma.paymentAttempt.findUniqueOrThrow({
           where: { reference: ${JSON.stringify(firstRef)} },
         });
         const res = await processReservationExpiryCheck({
           orderId: ${JSON.stringify(orderId)},
           paymentAttemptId: attempt.id,
           now: new Date(Date.now() + 31 * 60 * 1000),
         });
         if (res.outcome !== "RELEASED") {
           throw new Error("Expected RELEASED, got " + JSON.stringify(res));
         }
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        PAYSTACK_BASE_URL: "http://127.0.0.1:17099",
        PAYSTACK_SECRET_KEY: paystackSecret,
      },
    },
  );

  // 3. Return page detects EXPIRED and shows same-order Retry Payment button
  await expect(page.getByText("Payment Not Completed")).toBeVisible({ timeout: 10_000 });
  const retryBtn = page.getByRole("button", { name: /Retry Payment — ₦2,500/i });
  await expect(retryBtn).toBeVisible();
  await retryBtn.click();

  // 4. Redirects to Paystack with a NEW reference for the SAME order
  await expect(page).toHaveURL(/http:\/\/127\.0\.0\.1:17099\/pay\//, { timeout: 15_000 });
  const retryRef = (await page.getByTestId("paystack-ref").textContent())!.trim();
  expect(retryRef).not.toBe(firstRef);

  await page.locator("#return-link").click();
  await expect(page).toHaveURL(new RegExp(`/checkout/return\\?orderId=${orderId}$`));

  // 5. Confirm second attempt via signed webhook + worker
  const tx2 = initializedTransactions.get(retryRef)!;
  const eventKey = `e2e_retry_evt_${randomUUID()}`;
  const webhookBody = JSON.stringify({
    event: "charge.success",
    data: { id: eventKey, reference: retryRef, amount: tx2.amount, currency: "NGN" },
  });
  const signature = createHmac("sha512", paystackSecret)
    .update(Buffer.from(webhookBody, "utf8"))
    .digest("hex");

  const hookRes = await fetch(`${apiBase}/payments/paystack/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": signature },
    body: webhookBody,
  });
  expect(hookRes.status).toBe(200);

  await execFileAsync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       import { verifyAndConfirmPaystackEvent } from "./services/paymentConfirmationService.ts";
       (async () => {
         const evt = await prisma.paymentEvent.findFirstOrThrow({
           where: { providerEventKey: ${JSON.stringify(eventKey)} },
         });
         const result = await verifyAndConfirmPaystackEvent(evt.id);
         if (result.outcome !== "CONFIRMED") {
           throw new Error("Expected CONFIRMED, got " + JSON.stringify(result));
         }
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        PAYSTACK_BASE_URL: "http://127.0.0.1:17099",
        PAYSTACK_SECRET_KEY: paystackSecret,
      },
    },
  );

  await expect(page.getByText("Payment Confirmed")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("link", { name: "View Order" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
  await expect(page.getByText("Paid · Confirmed")).toBeVisible();
});

test("E03-REQ-12: late verified payment with stock shortfall shows ADMIN_REVIEW reassurance UI without Contact Support button", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const databaseUrl = process.env.TEST_DATABASE_URL!;

  // 1. Register shopper and checkout the last 1 jar of limitedProductId
  await page.goto("/login");
  await page.getByRole("button", { name: "Create An Account" }).click();
  await page.getByLabel("Name").fill("Amaka Late");
  await page.getByLabel("Email").fill(shopperLateEmail);
  await page.getByLabel("Password").fill(shopperPassword);
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto(`/products/${limitedProductId}`);
  await page.getByRole("button", { name: "Add to Cart" }).click();
  const cart = page.getByRole("complementary", { name: "Shopping Cart" });
  await cart.getByRole("button", { name: /proceed to checkout|checkout/i }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  await page.getByLabel("Label").fill("Home");
  await page.getByLabel("Street address").fill("8 Isaac John, GRA");
  await page.getByLabel("City").fill("Ikeja");
  await page.getByLabel("State").fill("Lagos");
  await page.getByLabel("Postal / Zip code").fill("100271");
  await page.getByRole("button", { name: /Continue to Review & Pay/i }).click();
  await page.getByRole("button", { name: /Pay ₦3,000 with Paystack/i }).click();

  await expect(page).toHaveURL(/http:\/\/127\.0\.0\.1:17099\/pay\//, { timeout: 15_000 });
  const lateRef = (await page.getByTestId("paystack-ref").textContent())!.trim();

  await page.locator("#return-link").click();
  await expect(page).toHaveURL(/\/checkout\/return\?orderId=/);
  const orderId = new URL(page.url()).searchParams.get("orderId")!;

  // 2. Expire hold and deplete stock to 0
  verifyOverrides.set(lateRef, { status: "abandoned", gateway_response: "Abandoned" });
  await execFileAsync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       import { processReservationExpiryCheck } from "./services/reservationRecoveryService.ts";
       (async () => {
         const attempt = await prisma.paymentAttempt.findUniqueOrThrow({
           where: { reference: ${JSON.stringify(lateRef)} },
         });
         await processReservationExpiryCheck({
           orderId: ${JSON.stringify(orderId)},
           paymentAttemptId: attempt.id,
           now: new Date(Date.now() + 31 * 60 * 1000),
         });
         await prisma.inventoryBalance.update({
           where: { productId: ${JSON.stringify(limitedProductId)} },
           data: { onHand: 0, reserved: 0 },
         });
         await prisma.product.update({
           where: { id: ${JSON.stringify(limitedProductId)} },
           data: { stock: 0 },
         });
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        PAYSTACK_BASE_URL: "http://127.0.0.1:17099",
        PAYSTACK_SECRET_KEY: paystackSecret,
      },
    },
  );

  // 3. Late verified payment arrives via webhook -> routed to ADMIN_REVIEW
  verifyOverrides.delete(lateRef);
  const tx = initializedTransactions.get(lateRef)!;
  const eventKey = `e2e_late_evt_${randomUUID()}`;
  const webhookBody = JSON.stringify({
    event: "charge.success",
    data: { id: eventKey, reference: lateRef, amount: tx.amount, currency: "NGN" },
  });
  const signature = createHmac("sha512", paystackSecret)
    .update(Buffer.from(webhookBody, "utf8"))
    .digest("hex");

  const hookRes = await fetch(`${apiBase}/payments/paystack/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": signature },
    body: webhookBody,
  });
  expect(hookRes.status).toBe(200);

  await execFileAsync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import { prisma } from "./config/prisma.ts";
       import { verifyAndConfirmPaystackEvent } from "./services/paymentConfirmationService.ts";
       (async () => {
         const evt = await prisma.paymentEvent.findFirstOrThrow({
           where: { providerEventKey: ${JSON.stringify(eventKey)} },
         });
         const result = await verifyAndConfirmPaystackEvent(evt.id);
         if (result.outcome !== "ADMIN_REVIEW") {
           throw new Error("Expected ADMIN_REVIEW, got " + JSON.stringify(result));
         }
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        PAYSTACK_BASE_URL: "http://127.0.0.1:17099",
        PAYSTACK_SECRET_KEY: paystackSecret,
      },
    },
  );

  // 4. Verify ADMIN_REVIEW UI copy & absence of Contact Support button
  await page.reload();
  await expect(page.getByText("Payment Received · Under Review")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "We received your payment" })).toBeVisible();
  await expect(page.getByText(/Please don't pay again/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /Contact Support/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Contact Support/i })).toHaveCount(0);

  // 5. Track in My Orders -> Admin Review tab shows the order
  await page.getByRole("link", { name: "Track in My Orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await page.getByRole("button", { name: "Admin Review" }).click();
  await expect(page.getByText(`Order #${orderId.slice(-8).toUpperCase()}`)).toBeVisible();
});
