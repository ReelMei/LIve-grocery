import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test } from "@playwright/test";

const tsxCli = path.resolve(import.meta.dirname, "../../server/node_modules/tsx/dist/cli.mjs");

const adminEmail = (process.env.ADMIN_EMAILS ?? "playwright-admin@example.com")
  .split(",")[0]
  .trim()
  .toLowerCase();
const adminPassword = "admin-browser-password";
const runId = randomUUID();
const customerEmail = `dispatch-e2e-cust-${runId}@example.com`;
const customerPassword = "customer-browser-password";
const courierEmail = `dispatch-e2e-courier-${runId}@example.com`;
const courierPassword = "courier-browser-password";
const courierName = `Dispatch E2E Courier ${runId.slice(0, 6)}`;
const courier2Email = `dispatch-e2e-courier2-${runId}@example.com`;
const courier2Name = `Dispatch E2E Backup ${runId.slice(0, 6)}`;
const orderId = randomUUID();
const orderShortId = `#${orderId.slice(-8).toUpperCase()}`;
const order2Id = randomUUID();
const order2ShortId = `#${order2Id.slice(-8).toUpperCase()}`;

test.beforeAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL");
  execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import bcrypt from "bcrypt";
       import { prisma } from "./config/prisma.ts";
       (async () => {
         const adminHash = await bcrypt.hash(${JSON.stringify(adminPassword)}, 10);
         await prisma.user.upsert({
           where: { email: ${JSON.stringify(adminEmail)} },
           update: { password: adminHash },
           create: { name: "Playwright Admin", email: ${JSON.stringify(adminEmail)}, password: adminHash },
         });
         const custHash = await bcrypt.hash(${JSON.stringify(customerPassword)}, 10);
         const customer = await prisma.user.create({
           data: { name: "E2E Dispatch Shopper", email: ${JSON.stringify(customerEmail)}, password: custHash, phone: "+2348099999999" },
         });
         const courierHash = await bcrypt.hash(${JSON.stringify(courierPassword)}, 10);
         await prisma.deliveryPartner.create({
           data: {
             name: ${JSON.stringify(courierName)},
             email: ${JSON.stringify(courierEmail)},
             password: courierHash,
             phone: "+2348088888888",
             vehicleType: "bike",
             isActive: true,
           },
         });
         await prisma.deliveryPartner.create({
           data: {
             name: ${JSON.stringify(courier2Name)},
             email: ${JSON.stringify(courier2Email)},
             password: courierHash,
             phone: "+2348077777777",
             vehicleType: "scooter",
             isActive: true,
           },
         });
         const now = new Date();
         await prisma.order.create({
           data: {
             id: ${JSON.stringify(orderId)},
             userId: customer.id,
             shippingAddress: {
               label: "Home",
               address: "42 Admiralty Way",
               city: "Lagos",
               state: "Lagos",
               zip: "101233",
               lat: null,
               lng: null,
             },
             currency: "NGN",
             paymentMethod: "card",
             subtotalKobo: 450000,
             deliveryFeeKobo: 50000,
             taxKobo: 0,
             totalKobo: 500000,
             paymentStatus: "PAID",
             fulfillmentStatus: "CONFIRMED",
             idempotencyKey: ${JSON.stringify(runId)},
             requestFingerprint: ${JSON.stringify(runId)},
             retryExpiresAt: new Date(now.getTime() + 86400000),
             paidAt: now,
             statusHistory: [
               {
                 paymentStatus: "PAID",
                 fulfillmentStatus: "CONFIRMED",
                 note: "Payment confirmed via Paystack.",
                 timestamp: now.toISOString(),
               },
             ],
           },
         });
         await prisma.order.create({
           data: {
             id: ${JSON.stringify(order2Id)},
             userId: customer.id,
             shippingAddress: {
               label: "Office",
               address: "18 Adeola Odeku St",
               city: "Lagos",
               state: "Lagos",
               zip: "101241",
               lat: null,
               lng: null,
             },
             currency: "NGN",
             paymentMethod: "card",
             subtotalKobo: 320000,
             deliveryFeeKobo: 50000,
             taxKobo: 0,
             totalKobo: 370000,
             paymentStatus: "PAID",
             fulfillmentStatus: "CONFIRMED",
             idempotencyKey: ${JSON.stringify(`${runId}-2`)},
             requestFingerprint: ${JSON.stringify(`${runId}-2`)},
             retryExpiresAt: new Date(now.getTime() + 86400000),
             paidAt: now,
             statusHistory: [
               {
                 paymentStatus: "PAID",
                 fulfillmentStatus: "CONFIRMED",
                 note: "Payment confirmed via Paystack.",
                 timestamp: now.toISOString(),
               },
             ],
           },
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
         await prisma.order.deleteMany({ where: { id: { in: [${JSON.stringify(orderId)}, ${JSON.stringify(order2Id)}] } } });
         await prisma.deliveryPartner.deleteMany({ where: { email: { in: [${JSON.stringify(courierEmail)}, ${JSON.stringify(courier2Email)}] } } });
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

test("admin assigns paid order, customer sees OTP without map, and courier completes via OTP", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  // 1. Admin signs in and assigns the paid order to the active courier
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/login");
  await adminPage.getByLabel("Email").fill(adminEmail);
  await adminPage.getByLabel("Password").fill(adminPassword);
  await adminPage.getByRole("button", { name: "Login", exact: true }).click();
  await expect(adminPage).toHaveURL(/\/$/);

  await adminPage.goto("/admin/orders");
  await expect(adminPage.getByRole("heading", { name: "Orders" })).toBeVisible();

  const orderRow = adminPage.locator("tr", { hasText: orderShortId });
  await expect(orderRow).toBeVisible();
  await orderRow.getByRole("button", { name: "Assign" }).click();

  const assignDialog = adminPage.getByRole("dialog");
  await expect(assignDialog).toBeVisible();
  await assignDialog.getByText(courierName).click();
  await assignDialog.getByRole("button", { name: "Confirm Assignment" }).click();
  await expect(assignDialog).toBeHidden();
  await expect(orderRow).toContainText(courierName);
  await expect(orderRow).toContainText("Assigned");
  await adminContext.close();

  // 2. Customer signs in and opens /orders/:id to view courier card, timeline, and 6-digit OTP
  const customerContext = await browser.newContext();
  const customerPage = await customerContext.newPage();
  await customerPage.goto("/login");
  await customerPage.getByLabel("Email").fill(customerEmail);
  await customerPage.getByLabel("Password").fill(customerPassword);
  await customerPage.getByRole("button", { name: "Login", exact: true }).click();
  await expect(customerPage).toHaveURL(/\/$/);

  await customerPage.goto(`/orders/${orderId}`);
  await expect(customerPage.getByRole("heading", { name: `Order ${orderShortId}` })).toBeVisible();
  await expect(customerPage.getByText("Rider Assigned").first()).toBeVisible();
  await expect(customerPage.getByText(courierName)).toBeVisible();
  await expect(customerPage.getByRole("heading", { name: "Delivery OTP" })).toBeVisible();
  await expect(customerPage.getByText("Live Tracking")).toHaveCount(0);

  // Extract the 6-digit OTP from the OrderOTP card
  const otpDigits = await customerPage
    .getByTestId("delivery-otp-digits")
    .locator("> div")
    .allTextContents();
  const realOtp = otpDigits.join("").trim();
  expect(realOtp).toMatch(/^\d{6}$/);

  // 3. Courier signs in on /delivery, accepts, advances, tests wrong OTP, then verifies real OTP
  const courierContext = await browser.newContext();
  const courierPage = await courierContext.newPage();
  await courierPage.goto("/delivery/login");
  await courierPage.getByLabel("Email").fill(courierEmail);
  await courierPage.getByLabel("Password").fill(courierPassword);
  await courierPage.getByRole("button", { name: "Sign In" }).click();
  await expect(courierPage).toHaveURL(/\/delivery$/);

  const jobCard = courierPage.locator("article", { hasText: orderShortId });
  await expect(jobCard).toBeVisible();

  await jobCard.getByRole("button", { name: "Accept Order" }).click();
  await expect(jobCard.getByRole("button", { name: "Mark Packed" })).toBeVisible();

  await jobCard.getByRole("button", { name: "Mark Packed" }).click();
  await expect(jobCard.getByRole("button", { name: "Out for Delivery" })).toBeVisible();

  await jobCard.getByRole("button", { name: "Out for Delivery" }).click();
  await expect(jobCard.getByRole("button", { name: "Confirm Delivery" })).toBeVisible();

  await jobCard.getByRole("button", { name: "Confirm Delivery" }).click();
  const otpDialog = courierPage.getByRole("dialog");
  await expect(otpDialog).toBeVisible();

  const wrongOtp = realOtp === "000000" ? "999999" : "000000";
  await otpDialog.getByLabel("6-digit Delivery OTP").fill(wrongOtp);
  await otpDialog.getByRole("button", { name: "Confirm Delivery" }).click();
  await expect(otpDialog.getByRole("alert")).toBeVisible();

  await otpDialog.getByLabel("6-digit Delivery OTP").fill(realOtp);
  await otpDialog.getByRole("button", { name: "Confirm Delivery" }).click();
  await expect(otpDialog).toBeHidden();

  await courierPage.getByRole("button", { name: /Completed \(1\)/ }).click();
  await expect(courierPage.locator("article", { hasText: orderShortId })).toContainText("Delivered");
  await courierContext.close();

  // 4. Customer reloads /orders/:id -> sees Delivered and OTP is cleared/hidden
  await customerPage.reload();
  await expect(customerPage.getByText("Delivered").first()).toBeVisible();
  await expect(customerPage.getByRole("heading", { name: "Delivery OTP" })).toHaveCount(0);
  await customerContext.close();
});

test("admin reassigns unaccepted order with rotated OTP, acceptance locks reassign, and customer cancels pre-delivery", async ({
  browser,
}) => {
  test.setTimeout(90_000);

  // 1. Admin assigns order2 to courier1
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/login");
  await adminPage.getByLabel("Email").fill(adminEmail);
  await adminPage.getByLabel("Password").fill(adminPassword);
  await adminPage.getByRole("button", { name: "Login", exact: true }).click();
  await expect(adminPage).toHaveURL(/\/$/);

  await adminPage.goto("/admin/orders");
  const orderRow = adminPage.locator("tr", { hasText: order2ShortId });
  await expect(orderRow).toBeVisible();
  await orderRow.getByRole("button", { name: "Assign", exact: true }).click();

  const assignDialog = adminPage.getByRole("dialog");
  await assignDialog.getByText(courierName).click();
  await assignDialog.getByRole("button", { name: "Confirm Assignment" }).click();
  await expect(assignDialog).toBeHidden();
  await expect(orderRow).toContainText(courierName);
  await expect(orderRow.getByRole("button", { name: "Reassign" })).toBeEnabled();

  // 2. Customer views initial courier1 and OTP on /orders/:id
  const customerContext = await browser.newContext();
  const customerPage = await customerContext.newPage();
  await customerPage.goto("/login");
  await customerPage.getByLabel("Email").fill(customerEmail);
  await customerPage.getByLabel("Password").fill(customerPassword);
  await customerPage.getByRole("button", { name: "Login", exact: true }).click();
  await expect(customerPage).toHaveURL(/\/$/);

  await customerPage.goto(`/orders/${order2Id}`);
  await expect(customerPage.getByText(courierName)).toBeVisible();
  const initialDigits = await customerPage
    .getByTestId("delivery-otp-digits")
    .locator("> div")
    .allTextContents();
  const initialOtp = initialDigits.join("").trim();
  expect(initialOtp).toMatch(/^\d{6}$/);

  // 3. Admin reassigns order2 to courier2 with reason
  await orderRow.getByRole("button", { name: "Reassign" }).click();
  const reassignDialog = adminPage.getByRole("dialog");
  await expect(reassignDialog).toBeVisible();
  await expect(reassignDialog.getByText(courierName)).toHaveCount(0);
  await reassignDialog.getByText(courier2Name).click();
  await reassignDialog.getByLabel("Reason (optional)").fill("Closer to pickup hub");
  await reassignDialog.getByRole("button", { name: "Confirm Reassignment" }).click();
  await expect(reassignDialog).toBeHidden();
  await expect(orderRow).toContainText(courier2Name);

  // 4. Customer reloads /orders/:id -> sees courier2 and rotated OTP
  await customerPage.reload();
  await expect(customerPage.getByText(courier2Name)).toBeVisible();
  const rotatedDigits = await customerPage
    .getByTestId("delivery-otp-digits")
    .locator("> div")
    .allTextContents();
  const rotatedOtp = rotatedDigits.join("").trim();
  expect(rotatedOtp).toMatch(/^\d{6}$/);
  expect(rotatedOtp).not.toBe(initialOtp);

  // 5. Courier2 accepts order2 -> Admin sees Reassign disabled
  const courier2Context = await browser.newContext();
  const courier2Page = await courier2Context.newPage();
  await courier2Page.goto("/delivery/login");
  await courier2Page.getByLabel("Email").fill(courier2Email);
  await courier2Page.getByLabel("Password").fill(courierPassword);
  await courier2Page.getByRole("button", { name: "Sign In" }).click();
  await expect(courier2Page).toHaveURL(/\/delivery$/);

  const jobCard = courier2Page.locator("article", { hasText: order2ShortId });
  await expect(jobCard).toBeVisible();
  await jobCard.getByRole("button", { name: "Accept Order" }).click();
  await expect(jobCard.getByRole("button", { name: "Mark Packed" })).toBeVisible();
  await courier2Context.close();

  await adminPage.reload();
  const acceptedRow = adminPage.locator("tr", { hasText: order2ShortId });
  await expect(acceptedRow.getByRole("button", { name: "Reassign" })).toBeDisabled();
  await adminContext.close();

  // 6. Customer cancels order2 before OUT_FOR_DELIVERY -> sees Cancelled timeline, no OTP, no courier
  await customerPage.getByRole("button", { name: "Cancel Order" }).click();
  const cancelDialog = customerPage.getByRole("dialog");
  await expect(cancelDialog).toBeVisible();
  await cancelDialog.getByLabel("Reason (optional)").fill("Plans changed");
  await cancelDialog.getByRole("button", { name: "Confirm Cancellation" }).click();
  await expect(cancelDialog).toBeHidden();

  await expect(customerPage.getByTestId("order-cancelled-banner")).toBeVisible();
  await expect(customerPage.getByTestId("order-cancelled-banner")).toContainText("Plans changed");
  await expect(customerPage.getByRole("heading", { name: "Delivery OTP" })).toHaveCount(0);
  await expect(customerPage.getByText(courier2Name)).toHaveCount(0);
  await expect(customerPage.getByRole("button", { name: "Cancel Order" })).toHaveCount(0);
  await customerContext.close();
});
