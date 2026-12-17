import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";
import {
  FulfillmentStatus,
  PaymentAttemptStatus,
  PaymentStatus,
  StockReservationStatus,
} from "../generated/prisma/client.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database");
process.env.DATABASE_URL = databaseUrl;

const jwtSecret = randomUUID();
const paystackSecret = `sk_test_${randomUUID().replace(/-/g, "")}`;
const clientUrl = "http://127.0.0.1:15174";
const runId = randomUUID().slice(0, 8);

process.env.JWT_SECRET = jwtSecret;
process.env.PAYSTACK_SECRET_KEY = paystackSecret;
process.env.CLIENT_URL = clientUrl;
delete process.env.INNGEST_EVENT_KEY;

interface MockInitBehavior {
  statusCode: number;
  body: Record<string, unknown>;
  delayMs?: number;
}
interface MockVerifyBehavior {
  statusCode: number;
  body: Record<string, unknown>;
}

const initQueue: MockInitBehavior[] = [];
const verifyOverrides = new Map<string, MockVerifyBehavior>();
const recordedInits: Array<Record<string, unknown>> = [];

const paystackMock = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = req.url ?? "";
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");

  if (req.method === "POST" && url === "/transaction/initialize") {
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    recordedInits.push(body);

    const queued = initQueue.shift();
    if (queued) {
      if (queued.delayMs) {
        await new Promise((r) => setTimeout(r, queued.delayMs));
      }
      res.writeHead(queued.statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(queued.body));
      return;
    }

    const reference = String(body.reference ?? `ref_${randomUUID()}`);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: true,
        message: "Authorization URL created",
        data: {
          authorization_url: `https://checkout.paystack.test/${reference}`,
          access_code: `acc_${reference}`,
          reference,
        },
      }),
    );
    return;
  }

  if (req.method === "GET" && url.startsWith("/transaction/verify/")) {
    const reference = decodeURIComponent(url.slice("/transaction/verify/".length));
    const override = verifyOverrides.get(reference);
    if (override) {
      res.writeHead(override.statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(override.body));
      return;
    }

    const matchedInit = recordedInits.find((i) => i.reference === reference);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: true,
        message: "Verification successful",
        data: {
          status: "success",
          reference,
          amount: matchedInit?.amount ?? 0,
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

paystackMock.listen(0, "127.0.0.1");
await once(paystackMock, "listening");
const mockAddr = paystackMock.address();
assert.ok(mockAddr && typeof mockAddr === "object");
process.env.PAYSTACK_BASE_URL = `http://127.0.0.1:${mockAddr.port}`;

const { app } = await import("../server.js");
const { prisma } = await import("../config/prisma.js");
const { verifyAndConfirmPaystackEvent } = await import(
  "../services/paymentConfirmationService.js"
);
const {
  processReservationExpiryCheck,
  reconcileUnconfirmedPayments,
  sweepExpiredReservations,
} = await import("../services/reservationRecoveryService.js");

const server = app.listen(0, "127.0.0.1");
let baseUrl: string;
const createdUserIds: string[] = [];
const createdProductIds: string[] = [];
const createdEventKeys: string[] = [];

before(async () => {
  await once(server, "listening");
  const bound = server.address();
  assert.ok(bound && typeof bound === "object");
  baseUrl = `http://127.0.0.1:${bound.port}/api`;
});

after(async () => {
  try {
    if (createdEventKeys.length > 0) {
      await prisma.paymentEvent.deleteMany({
        where: { providerEventKey: { in: createdEventKeys } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.order.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    if (createdProductIds.length > 0) {
      await prisma.product.deleteMany({
        where: { id: { in: createdProductIds } },
      });
    }
  } finally {
    await Promise.all([
      prisma.$disconnect(),
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
      new Promise<void>((resolve, reject) =>
        paystackMock.close((err) => (err ? reject(err) : resolve())),
      ),
    ]);
  }
});

async function api(
  path: string,
  method = "GET",
  body?: unknown,
  token?: string,
  headers?: Record<string, string>,
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, any>) : null,
  };
}

async function createCustomer(label: string) {
  const email = `rec-${label}-${runId}-${randomUUID().slice(0, 6)}@example.com`;
  const res = await api("/auth/register", "POST", {
    name: `Customer ${label}`,
    email,
    password: "password-1234",
  });
  assert.equal(res.status, 201);
  createdUserIds.push(res.body!.user.id);
  return { token: res.body!.token as string, userId: res.body!.user.id as string, email };
}

async function createProduct(opts: {
  name: string;
  priceKobo: number;
  onHand: number;
  inventoryMode?: "PREPACKED" | "BULK";
  basePortionSize?: number;
  portionUnit?: string;
}) {
  const sku = `REC-${runId}-${randomUUID().slice(0, 6)}`;
  const product = await prisma.product.create({
    data: {
      sku,
      name: opts.name,
      description: `${opts.name} description`,
      price: opts.priceKobo / 100,
      priceKobo: opts.priceKobo,
      image: "/uploads/test.png",
      category: "groceries",
      inventoryMode: opts.inventoryMode ?? "PREPACKED",
      basePortionSize: opts.basePortionSize ?? 1,
      portionUnit: opts.portionUnit ?? "pack",
      unit: `${opts.basePortionSize ?? 1} ${opts.portionUnit ?? "pack"}`,
      stock: opts.onHand,
      isActive: true,
      inventoryBalance: {
        create: {
          onHand: opts.onHand,
          reserved: 0,
        },
      },
    },
    include: { inventoryBalance: true },
  });
  createdProductIds.push(product.id);
  return product;
}

async function startCheckout(token: string, productId: string, portions = 1, key = randomUUID()) {
  const res = await api(
    "/checkout",
    "POST",
    {
      address: {
        label: "Home",
        address: "14 Admiralty Way, Lekki",
        city: "Lagos",
        state: "Lagos",
        zip: "106104",
      },
      saveAddress: false,
      items: [{ productId, portions }],
    },
    token,
    { "Idempotency-Key": key },
  );
  return res;
}

async function sendSignedWebhook(reference: string, amountKobo: number, eventKey = `evt_${randomUUID()}`) {
  createdEventKeys.push(eventKey);
  const rawBody = JSON.stringify({
    event: "charge.success",
    data: { id: eventKey, reference, amount: amountKobo, currency: "NGN" },
  });
  const sig = createHmac("sha512", paystackSecret).update(Buffer.from(rawBody, "utf8")).digest("hex");
  const res = await fetch(`${baseUrl}/payments/paystack/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": sig },
    body: rawBody,
  });
  assert.equal(res.status, 200);
  const evt = await prisma.paymentEvent.findFirstOrThrow({
    where: { providerEventKey: eventKey },
  });
  return evt;
}

test("E03-REQ-08, E03-REQ-09, E03-REQ-10: retry reuses ACTIVE attempt (200), enforces idempotency & fingerprint (409), reacquires released stock at original price (201), and blocks after retryExpiresAt", async () => {
  const customer = await createCustomer("retry");
  const otherCustomer = await createCustomer("other");
  const product = await createProduct({ name: "Ofada Rice", priceKobo: 400_000, onHand: 5 });

  // Initial checkout: 2 packs @ ₦4,000 = ₦8,000 (800,000 kobo)
  const checkoutRes = await startCheckout(customer.token, product.id, 2);
  assert.equal(checkoutRes.status, 201);
  const orderId = checkoutRes.body!.order.id as string;
  const firstRef = checkoutRes.body!.paymentAttempt.reference as string;
  const originalTotalKobo = checkoutRes.body!.order.totalKobo as number;

  // Missing/invalid Idempotency-Key -> 400
  const badKeyRes = await api(`/orders/${orderId}/payment-attempts`, "POST", {}, customer.token, {
    "Idempotency-Key": "not-a-uuid",
  });
  assert.equal(badKeyRes.status, 400);

  // Non-empty body with fresh key -> 400
  const badBodyRes = await api(
    `/orders/${orderId}/payment-attempts`,
    "POST",
    { extra: "nope" },
    customer.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(badBodyRes.status, 400);

  // Unowned order -> 404
  const unownedRes = await api(
    `/orders/${orderId}/payment-attempts`,
    "POST",
    {},
    otherCustomer.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(unownedRes.status, 404);

  // Retry while ACTIVE attempt exists -> 200 reusing same reference (INV-3)
  const reuseRes = await api(`/orders/${orderId}/payment-attempts`, "POST", {}, customer.token, {
    "Idempotency-Key": randomUUID(),
  });
  assert.equal(reuseRes.status, 200);
  assert.equal(reuseRes.body!.order.id, orderId);
  assert.equal(reuseRes.body!.paymentAttempt.reference, firstRef);

  // Expire the first attempt at 30m (Paystack says abandoned) -> releases stock
  verifyOverrides.set(firstRef, {
    statusCode: 200,
    body: {
      status: true,
      data: {
        status: "abandoned",
        reference: firstRef,
        amount: originalTotalKobo,
        currency: "NGN",
        gateway_response: "Abandoned",
      },
    },
  });
  const exp = await processReservationExpiryCheck({
    orderId,
    paymentAttemptId: checkoutRes.body!.paymentAttempt.id,
    now: new Date(Date.now() + 31 * 60 * 1000),
  });
  assert.equal(exp.outcome, "RELEASED");

  // Confirm stock was released back to available = 5
  const balAfterRelease = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: product.id },
  });
  assert.equal(balAfterRelease.reserved, 0);

  // Change product price in catalog AFTER original quote (INV-1: retry MUST charge original quote!)
  await prisma.product.update({
    where: { id: product.id },
    data: { priceKobo: 999_900, price: 9999 },
  });

  // Same-order retry -> 201 new ACTIVE attempt at original price + reacquires 2 units
  const retryKey = randomUUID();
  const retryRes = await api(`/orders/${orderId}/payment-attempts`, "POST", {}, customer.token, {
    "Idempotency-Key": retryKey,
  });
  assert.equal(retryRes.status, 201);
  assert.equal(retryRes.body!.order.id, orderId);
  assert.equal(retryRes.body!.order.totalKobo, originalTotalKobo);
  assert.equal(retryRes.body!.paymentAttempt.amountKobo, originalTotalKobo);
  assert.notEqual(retryRes.body!.paymentAttempt.reference, firstRef);
  assert.equal(retryRes.body!.paymentAttempt.status, PaymentAttemptStatus.ACTIVE);

  const balAfterRetry = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: product.id },
  });
  assert.equal(balAfterRetry.reserved, 2);

  // Idempotent replay with same Idempotency-Key + {} -> 200 same reference (E03-REQ-08)
  const replayRes = await api(`/orders/${orderId}/payment-attempts`, "POST", {}, customer.token, {
    "Idempotency-Key": retryKey,
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.body!.paymentAttempt.reference, retryRes.body!.paymentAttempt.reference);

  // Reuse same Idempotency-Key with DIFFERENT payload -> 409 (E03-REQ-09)
  const conflictRes = await api(
    `/orders/${orderId}/payment-attempts`,
    "POST",
    { tampered: true },
    customer.token,
    { "Idempotency-Key": retryKey },
  );
  assert.equal(conflictRes.status, 409);

  // Past retryExpiresAt -> 409 (E03-REQ-10)
  await prisma.order.update({
    where: { id: orderId },
    data: { retryExpiresAt: new Date(Date.now() - 60_000) },
  });
  const pastWindowRes = await api(
    `/orders/${orderId}/payment-attempts`,
    "POST",
    {},
    customer.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(pastWindowRes.status, 409);
});

test("E03-REQ-11: 30m hold extends once by 10m when pending/unreachable, releases at 40m, sweep cleans stale INITIALIZING, and 24h reconciliation closes expired orders", async () => {
  const customer = await createCustomer("expiry");
  const product = await createProduct({ name: "Plantain Bunch", priceKobo: 300_000, onHand: 4 });

  const checkoutRes = await startCheckout(customer.token, product.id, 2);
  assert.equal(checkoutRes.status, 201);
  const orderId = checkoutRes.body!.order.id as string;
  const attemptId = checkoutRes.body!.paymentAttempt.id as string;
  const ref = checkoutRes.body!.paymentAttempt.reference as string;

  const initialRes = await prisma.stockReservation.findFirstOrThrow({
    where: { orderId, status: StockReservationStatus.ACTIVE },
  });

  // At 30m: Paystack is 503 unreachable -> single +10m extension
  verifyOverrides.set(ref, {
    statusCode: 503,
    body: { status: false, message: "Paystack temporarily unavailable" },
  });
  const at30m = new Date(initialRes.expiresAt.getTime() + 1000);
  const check1 = await processReservationExpiryCheck({
    orderId,
    paymentAttemptId: attemptId,
    now: at30m,
  });
  assert.equal(check1.outcome, "EXTENDED");

  const extendedRes = await prisma.stockReservation.findUniqueOrThrow({
    where: { id: initialRes.id },
  });
  assert.ok(extendedRes.extendedAt, "extendedAt must be set after single extension");
  assert.equal(
    extendedRes.expiresAt.getTime() - initialRes.expiresAt.getTime(),
    10 * 60 * 1000,
    "expiresAt must extend by exactly 10 minutes",
  );

  // Premature expiry check at ~35m (before extended 40m expiresAt) must return SKIPPED and keep stock reserved
  const at35m = new Date(initialRes.expiresAt.getTime() + 5 * 60 * 1000);
  const prematureCheck = await processReservationExpiryCheck({
    orderId,
    paymentAttemptId: attemptId,
    now: at35m,
  });
  assert.equal(prematureCheck.outcome, "SKIPPED");

  const stillActiveRes = await prisma.stockReservation.findUniqueOrThrow({
    where: { id: initialRes.id },
  });
  assert.equal(stillActiveRes.status, StockReservationStatus.ACTIVE);
  const balAt35m = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: product.id },
  });
  assert.equal(balAt35m.reserved, 2, "Premature expiry check must not release extended stock hold");

  // At 40m: Paystack still reports pending -> MUST NOT extend a second time; releases stock!
  verifyOverrides.set(ref, {
    statusCode: 200,
    body: {
      status: true,
      data: {
        status: "pending",
        reference: ref,
        amount: checkoutRes.body!.order.totalKobo,
        currency: "NGN",
      },
    },
  });
  const at40m = new Date(extendedRes.expiresAt.getTime() + 1000);
  const sweep = await sweepExpiredReservations(at40m);
  assert.ok(sweep.released >= 1);

  const releasedRes = await prisma.stockReservation.findUniqueOrThrow({
    where: { id: initialRes.id },
  });
  assert.equal(releasedRes.status, StockReservationStatus.RELEASED);

  const bal = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: product.id } });
  const prod = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  assert.equal(bal.reserved, 0);
  assert.equal(prod.stock, bal.onHand);

  const orderAfterRelease = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  assert.equal(orderAfterRelease.paymentStatus, PaymentStatus.EXPIRED);
  assert.equal(orderAfterRelease.fulfillmentStatus, FulfillmentStatus.AWAITING_PAYMENT);

  const attemptAfterRelease = await prisma.paymentAttempt.findUniqueOrThrow({
    where: { id: attemptId },
  });
  assert.equal(attemptAfterRelease.status, PaymentAttemptStatus.EXPIRED);
  assert.ok(attemptAfterRelease.reconcileUntil.getTime() > at40m.getTime());

  // Stale INITIALIZING > 2m cleanup via sweepExpiredReservations
  const checkoutStale = await startCheckout(customer.token, product.id, 1);
  assert.equal(checkoutStale.status, 201);
  const staleAttemptId = checkoutStale.body!.paymentAttempt.id as string;
  const staleOrderId = checkoutStale.body!.order.id as string;
  await prisma.paymentAttempt.update({
    where: { id: staleAttemptId },
    data: {
      status: PaymentAttemptStatus.INITIALIZING,
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    },
  });
  const staleSweep = await sweepExpiredReservations(new Date());
  assert.ok(staleSweep.staleInitializingCleaned >= 1);

  const staleAttemptAfter = await prisma.paymentAttempt.findUniqueOrThrow({
    where: { id: staleAttemptId },
  });
  assert.equal(staleAttemptAfter.status, PaymentAttemptStatus.FAILED);
  const staleOrderAfter = await prisma.order.findUniqueOrThrow({ where: { id: staleOrderId } });
  assert.equal(staleOrderAfter.paymentStatus, PaymentStatus.FAILED);

  // After 24h: reconcileUnconfirmedPayments closes expired orders to EXPIRED / CANCELLED
  const after25h = new Date(Date.now() + 25 * 60 * 60 * 1000);
  const rec = await reconcileUnconfirmedPayments(after25h);
  assert.ok(rec.closedOrders >= 1);

  const closedOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  assert.equal(closedOrder.paymentStatus, PaymentStatus.EXPIRED);
  assert.equal(closedOrder.fulfillmentStatus, FulfillmentStatus.CANCELLED);
});

test("E03-REQ-12: late verified payment reacquires stock when available (PAID/CONFIRMED), routes to PAID/ADMIN_REVIEW when short, and detects duplicate charges without auto-refund", async () => {
  const customer = await createCustomer("late");
  const prodOk = await createProduct({ name: "Garri Ijebu", priceKobo: 200_000, onHand: 5 });
  const prodShort = await createProduct({ name: "Limited Honey", priceKobo: 500_000, onHand: 2 });

  // Case 1: Late verified payment when all items are in stock -> PAID / CONFIRMED at original price
  const c1 = await startCheckout(customer.token, prodOk.id, 2);
  assert.equal(c1.status, 201);
  const order1Id = c1.body!.order.id as string;
  const ref1 = c1.body!.paymentAttempt.reference as string;

  verifyOverrides.set(ref1, {
    statusCode: 200,
    body: { status: true, data: { status: "abandoned", reference: ref1, amount: 400_000, currency: "NGN" } },
  });
  await processReservationExpiryCheck({
    orderId: order1Id,
    paymentAttemptId: c1.body!.paymentAttempt.id,
    now: new Date(Date.now() + 31 * 60 * 1000),
  });

  // Change catalog price; late payment still verifies against original 400,000 kobo!
  await prisma.product.update({ where: { id: prodOk.id }, data: { priceKobo: 750_000, price: 7500 } });
  verifyOverrides.set(ref1, {
    statusCode: 200,
    body: { status: true, data: { status: "success", reference: ref1, amount: 400_000, currency: "NGN" } },
  });

  const rec1 = await reconcileUnconfirmedPayments(new Date(Date.now() + 35 * 60 * 1000));
  assert.ok(rec1.confirmed >= 1);

  const order1After = await prisma.order.findUniqueOrThrow({ where: { id: order1Id } });
  assert.equal(order1After.paymentStatus, PaymentStatus.PAID);
  assert.equal(order1After.fulfillmentStatus, FulfillmentStatus.CONFIRMED);
  assert.equal(order1After.totalKobo, 400_000);

  const bal1 = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: prodOk.id } });
  assert.equal(bal1.onHand, 3);
  assert.equal(bal1.reserved, 0);

  const committedAudit = await prisma.stockReservation.findMany({
    where: { orderId: order1Id, status: StockReservationStatus.COMMITTED },
  });
  assert.equal(committedAudit.length, 1);

  // Case 2: Late verified payment when stock is short -> deducts 0 stock, PAID / ADMIN_REVIEW
  const c2 = await startCheckout(customer.token, prodShort.id, 2);
  assert.equal(c2.status, 201);
  const order2Id = c2.body!.order.id as string;
  const ref2 = c2.body!.paymentAttempt.reference as string;

  verifyOverrides.set(ref2, {
    statusCode: 200,
    body: { status: true, data: { status: "abandoned", reference: ref2, amount: 1_000_000, currency: "NGN" } },
  });
  await processReservationExpiryCheck({
    orderId: order2Id,
    paymentAttemptId: c2.body!.paymentAttempt.id,
    now: new Date(Date.now() + 31 * 60 * 1000),
  });

  // Another shopper buys 1 unit -> only 1 remains, order2 needs 2!
  await prisma.inventoryBalance.update({ where: { productId: prodShort.id }, data: { onHand: 1 } });
  await prisma.product.update({ where: { id: prodShort.id }, data: { stock: 1 } });

  verifyOverrides.set(ref2, {
    statusCode: 200,
    body: { status: true, data: { status: "success", reference: ref2, amount: 1_000_000, currency: "NGN" } },
  });
  const evt2 = await sendSignedWebhook(ref2, 1_000_000);
  const outcome2 = await verifyAndConfirmPaystackEvent(evt2.id);
  assert.equal(outcome2.outcome, "ADMIN_REVIEW");
  assert.equal(outcome2.reason, "LATE_PAYMENT_INSUFFICIENT_STOCK");

  const order2After = await prisma.order.findUniqueOrThrow({ where: { id: order2Id } });
  assert.equal(order2After.paymentStatus, PaymentStatus.PAID);
  assert.equal(order2After.fulfillmentStatus, FulfillmentStatus.ADMIN_REVIEW);
  assert.equal(order2After.adminReviewReason, "LATE_PAYMENT_INSUFFICIENT_STOCK");

  const bal2 = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: prodShort.id } });
  assert.equal(bal2.onHand, 1, "Zero stock must be deducted on late-payment shortfall");
  assert.equal(bal2.reserved, 0);

  // Case 3: Duplicate charge on a SECOND PaymentAttempt of an already-PAID order -> ADMIN_REVIEW (DUPLICATE_PAYMENT_ATTEMPT)
  const dupRef = `lg_dup_${randomUUID().slice(0, 8)}`;
  await prisma.paymentAttempt.create({
    data: {
      orderId: order1Id,
      idempotencyKey: randomUUID(),
      requestFingerprint: "dup-test",
      provider: "PAYSTACK",
      reference: dupRef,
      amountKobo: 400_000,
      currency: "NGN",
      status: PaymentAttemptStatus.EXPIRED,
      reconcileUntil: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  verifyOverrides.set(dupRef, {
    statusCode: 200,
    body: { status: true, data: { status: "success", reference: dupRef, amount: 400_000, currency: "NGN" } },
  });

  const dupEvt = await sendSignedWebhook(dupRef, 400_000);
  const dupOutcome = await verifyAndConfirmPaystackEvent(dupEvt.id);
  assert.equal(dupOutcome.outcome, "ADMIN_REVIEW");
  assert.equal(dupOutcome.reason, "DUPLICATE_PAYMENT_ATTEMPT");

  const order1Dup = await prisma.order.findUniqueOrThrow({ where: { id: order1Id } });
  assert.equal(order1Dup.paymentStatus, PaymentStatus.PAID);
  assert.equal(order1Dup.fulfillmentStatus, FulfillmentStatus.ADMIN_REVIEW);
  assert.equal(order1Dup.adminReviewReason, "DUPLICATE_PAYMENT_ATTEMPT");

  const bal1AfterDup = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: prodOk.id },
  });
  assert.equal(bal1AfterDup.onHand, 3, "Duplicate charge must not deduct stock a second time");
});

test("E03-REQ-13: concurrent checkouts for last unit, concurrent retries on one order, and duplicate webhooks hold all DB invariants", async () => {
  const cA = await createCustomer("concA");
  const cB = await createCustomer("concB");
  const lastUnitProd = await createProduct({ name: "Last Yam", priceKobo: 350_000, onHand: 1 });

  // 1. Two customers simultaneously check out for the last 1 unit
  const [resA, resB] = await Promise.all([
    startCheckout(cA.token, lastUnitProd.id, 1),
    startCheckout(cB.token, lastUnitProd.id, 1),
  ]);
  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], "Exactly one concurrent checkout must win the last unit");

  const balLast = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: lastUnitProd.id },
  });
  const prodLast = await prisma.product.findUniqueOrThrow({ where: { id: lastUnitProd.id } });
  assert.equal(balLast.onHand, 1);
  assert.equal(balLast.reserved, 1);
  assert.equal(prodLast.stock, 0);

  // 2. Concurrent payment-attempts on the same expired order
  const retryProd = await createProduct({ name: "Palm Oil", priceKobo: 250_000, onHand: 5 });
  const initial = await startCheckout(cA.token, retryProd.id, 1);
  assert.equal(initial.status, 201);
  const retryOrderId = initial.body!.order.id as string;
  const initialRef = initial.body!.paymentAttempt.reference as string;

  verifyOverrides.set(initialRef, {
    statusCode: 200,
    body: { status: true, data: { status: "abandoned", reference: initialRef, amount: 250_000, currency: "NGN" } },
  });
  await processReservationExpiryCheck({
    orderId: retryOrderId,
    paymentAttemptId: initial.body!.paymentAttempt.id,
    now: new Date(Date.now() + 31 * 60 * 1000),
  });

  // Add a small delay on the first Paystack init so the two requests truly overlap
  initQueue.push({
    statusCode: 200,
    delayMs: 80,
    body: {
      status: true,
      message: "Authorization URL created",
      data: {
        authorization_url: "https://checkout.paystack.test/conc_retry",
        access_code: "acc_conc_retry",
        reference: "ignored_by_service",
      },
    },
  });

  const [r1, r2] = await Promise.all([
    api(`/orders/${retryOrderId}/payment-attempts`, "POST", {}, cA.token, {
      "Idempotency-Key": randomUUID(),
    }),
    api(`/orders/${retryOrderId}/payment-attempts`, "POST", {}, cA.token, {
      "Idempotency-Key": randomUUID(),
    }),
  ]);

  const activeAttempts = await prisma.paymentAttempt.findMany({
    where: {
      orderId: retryOrderId,
      status: { in: [PaymentAttemptStatus.INITIALIZING, PaymentAttemptStatus.ACTIVE] },
    },
  });
  assert.equal(activeAttempts.length, 1, "At most one active payment attempt may exist per order");
  assert.ok([r1.status, r2.status].includes(201), "One concurrent retry should succeed with 201");
  assert.ok(
    [r1.status, r2.status].every((s) => s === 201 || s === 200 || s === 409),
    `Second concurrent retry must reuse (200) or see in-flight conflict (409), got ${r1.status}, ${r2.status}`,
  );

  const retryBal = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: retryProd.id },
  });
  assert.equal(retryBal.reserved, 1, "Stock must be reserved exactly once across concurrent retries");

  // 3. Duplicate charge.success webhooks on the same confirmed attempt -> single stock commit (ALREADY_PAID)
  const winningRef = activeAttempts[0].reference;
  const evtA = await sendSignedWebhook(winningRef, 250_000, `dup_a_${randomUUID()}`);
  const evtB = await sendSignedWebhook(winningRef, 250_000, `dup_b_${randomUUID()}`);

  const [outA, outB] = await Promise.all([
    verifyAndConfirmPaystackEvent(evtA.id),
    verifyAndConfirmPaystackEvent(evtB.id),
  ]);
  const outcomes = [outA.outcome, outB.outcome].sort();
  assert.deepEqual(outcomes, ["ALREADY_PAID", "CONFIRMED"]);

  const retryBalAfter = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: retryProd.id },
  });
  assert.equal(retryBalAfter.onHand, 4, "Stock must be committed exactly once");
  assert.equal(retryBalAfter.reserved, 0);
});
