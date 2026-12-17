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
const shopperPassword = "e2e-checkout-password";
const productName = `E2E Tomatoes ${runId}`;
const productSku = `E2E-TOM-${runId}`;

let paystackServer: Server;
const initializedTransactions = new Map<
  string,
  { amount: number; callbackUrl: string; reference: string }
>();

let seededProductId = "";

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
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: true,
          message: "Verification successful",
          data: {
            status: "success",
            reference,
            amount: tx?.amount ?? 0,
            currency: "NGN",
            gateway_response: "Successful",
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

  // Seed one active stocked product in DB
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
         console.log("PRODUCT_ID:" + product.id);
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
  if (!match) throw new Error(`Failed to seed product: ${output}`);
  seededProductId = match[1];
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
         const user = await prisma.user.findUnique({ where: { email: ${JSON.stringify(shopperEmail)} } });
         if (user) {
           await prisma.order.deleteMany({ where: { userId: user.id } });
           await prisma.user.delete({ where: { id: user.id } });
         }
         await prisma.product.deleteMany({ where: { sku: ${JSON.stringify(productSku)} } });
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
