import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";
import { PaymentAttemptStatus, PaymentEventStatus, StockReservationStatus } from "../generated/prisma/client.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database");
process.env.DATABASE_URL = databaseUrl;

const jwtSecret = randomUUID();
const paystackSecret = `sk_test_${randomUUID().replace(/-/g, "")}`;
const clientUrl = "http://127.0.0.1:15173";
const runId = randomUUID().slice(0, 8);

process.env.JWT_SECRET = jwtSecret;
process.env.PAYSTACK_SECRET_KEY = paystackSecret;
process.env.CLIENT_URL = clientUrl;
delete process.env.INNGEST_EVENT_KEY;

// Local Paystack mock HTTP server
interface MockInitBehavior {
  statusCode: number;
  body: Record<string, unknown>;
}
interface MockVerifyBehavior {
  statusCode: number;
  body: Record<string, unknown>;
}

let nextInitBehavior: MockInitBehavior | null = null;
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

    if (nextInitBehavior) {
      const behavior = nextInitBehavior;
      nextInitBehavior = null;
      res.writeHead(behavior.statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(behavior.body));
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
    body: text ? JSON.parse(text) : null,
  };
}

async function createCustomer(name: string) {
  const email = `checkout-${name}-${runId}-${randomUUID().slice(0, 4)}@example.com`;
  const res = await api("/auth/register", "POST", {
    name: `Shopper ${name}`,
    email,
    password: "checkout-password-123",
  });
  assert.equal(res.status, 201);
  createdUserIds.push(res.body.user.id);
  return {
    token: res.body.token as string,
    user: res.body.user as { id: string; email: string },
  };
}

async function createProduct(opts: {
  name: string;
  priceKobo: number;
  inventoryMode: "PREPACKED" | "BULK";
  basePortionSize: number;
  portionUnit: string;
  onHand: number;
  isActive?: boolean;
}) {
  const product = await prisma.product.create({
    data: {
      name: `${opts.name}-${runId}`,
      price: opts.priceKobo / 100,
      priceKobo: opts.priceKobo,
      image: "/uploads/test.png",
      category: "groceries",
      inventoryMode: opts.inventoryMode,
      basePortionSize: opts.basePortionSize,
      portionUnit: opts.portionUnit,
      unit: `${opts.basePortionSize} ${opts.portionUnit}`,
      stock: opts.onHand,
      isActive: opts.isActive ?? true,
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

function signWebhook(rawBody: string, secret = paystackSecret): string {
  return createHmac("sha512", secret).update(Buffer.from(rawBody, "utf8")).digest("hex");
}

test("E03-REQ-01: saved-address checkout reserves stock for 30m, computes kobo totals (tax=0), replays idempotently, and handles Paystack 4xx/5xx", async () => {
  const shopper = await createCustomer("req01");
  const addrRes = await api(
    "/addresses",
    "POST",
    {
      label: "Home",
      address: "14 Admiralty Way",
      city: "Lagos",
      state: "Lagos",
      zip: "106104",
      isDefault: true,
    },
    shopper.token,
  );
  assert.equal(addrRes.status, 201);
  const addressId = addrRes.body.address.id as string;

  // Retired POST /api/orders returns 410 for customers
  const retiredRes = await api("/orders", "POST", { items: [] }, shopper.token);
  assert.equal(retiredRes.status, 410);

  // Public delivery-settings read returns singleton
  const settingsRes = await api("/delivery-settings", "GET");
  assert.equal(settingsRes.status, 200);
  assert.equal(settingsRes.body.settings.id, "default");

  const rice = await createProduct({
    name: "Ofada Rice",
    priceKobo: 80_000,
    inventoryMode: "BULK",
    basePortionSize: 500,
    portionUnit: "g",
    onHand: 5000,
  });
  const yam = await createProduct({
    name: "Yam Pack",
    priceKobo: 150_000,
    inventoryMode: "PREPACKED",
    basePortionSize: 1,
    portionUnit: "pack",
    onHand: 10,
  });

  const idempotencyKey = randomUUID();
  const payload = {
    addressId,
    items: [
      { productId: rice.id, portions: 3 }, // 1500g, 240_000 kobo
      { productId: yam.id, portions: 2 }, // 2 packs, 300_000 kobo
    ],
  };

  const res = await api("/checkout", "POST", payload, shopper.token, {
    "Idempotency-Key": idempotencyKey,
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.order.currency, "NGN");
  assert.equal(res.body.order.subtotalKobo, 540_000);
  assert.equal(res.body.order.taxKobo, 0);
  assert.equal(
    res.body.order.totalKobo,
    res.body.order.subtotalKobo + res.body.order.deliveryFeeKobo,
  );
  assert.equal(res.body.order.paymentStatus, "PENDING");
  assert.equal(res.body.order.fulfillmentStatus, "AWAITING_PAYMENT");
  assert.equal(res.body.order.nextAction, "CONTINUE_PAYMENT");
  assert.equal(res.body.paymentAttempt.status, PaymentAttemptStatus.ACTIVE);
  assert.ok(res.body.paymentAttempt.authorizationUrl.startsWith("https://checkout.paystack.test/"));

  // Callback URL points to /checkout/return?orderId=<id>
  const lastInit = recordedInits.find((i) => i.reference === res.body.paymentAttempt.reference);
  assert.equal(lastInit?.callback_url, `${clientUrl}/checkout/return?orderId=${res.body.order.id}`);

  // Verify InventoryBalance.reserved and Product.stock mirror
  const riceBal = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: rice.id } });
  const riceProd = await prisma.product.findUniqueOrThrow({ where: { id: rice.id } });
  assert.equal(riceBal.reserved, 1500);
  assert.equal(riceProd.stock, 3500);

  const yamBal = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: yam.id } });
  const yamProd = await prisma.product.findUniqueOrThrow({ where: { id: yam.id } });
  assert.equal(yamBal.reserved, 2);
  assert.equal(yamProd.stock, 8);

  const reservations = await prisma.stockReservation.findMany({
    where: { orderId: res.body.order.id },
  });
  assert.equal(reservations.length, 2);
  assert.ok(reservations.every((r) => r.status === StockReservationStatus.ACTIVE));

  // Idempotent replay returns same order without double-reserving
  const replay = await api("/checkout", "POST", payload, shopper.token, {
    "Idempotency-Key": idempotencyKey,
  });
  assert.equal(replay.status, 201);
  assert.equal(replay.body.order.id, res.body.order.id);
  const riceBalAfterReplay = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: rice.id },
  });
  assert.equal(riceBalAfterReplay.reserved, 1500);

  // Same key with different payload -> 409
  const conflict = await api(
    "/checkout",
    "POST",
    { addressId, items: [{ productId: yam.id, portions: 1 }] },
    shopper.token,
    { "Idempotency-Key": idempotencyKey },
  );
  assert.equal(conflict.status, 409);

  // Paystack 4xx releases hold and returns 502
  const key4xx = randomUUID();
  const payload4xx = { addressId, items: [{ productId: yam.id, portions: 1 }] };
  nextInitBehavior = { statusCode: 400, body: { status: false, message: "Invalid email" } };
  const err4xx = await api("/checkout", "POST", payload4xx, shopper.token, {
    "Idempotency-Key": key4xx,
  });
  assert.equal(err4xx.status, 502);
  const yamBalAfter4xx = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: yam.id },
  });
  assert.equal(yamBalAfter4xx.reserved, 2); // unchanged from first order

  // Replaying 4xx-failed checkout returns 502 (not 201 with authorizationUrl: null)
  const replay4xx = await api("/checkout", "POST", payload4xx, shopper.token, {
    "Idempotency-Key": key4xx,
  });
  assert.equal(replay4xx.status, 502);
  assert.equal(replay4xx.body.orderId, err4xx.body.orderId);

  // Paystack 5xx keeps hold active and returns 503 retryable
  const key5xx = randomUUID();
  const payload5xx = { addressId, items: [{ productId: yam.id, portions: 1 }] };
  nextInitBehavior = { statusCode: 503, body: { status: false, message: "Paystack outage" } };
  const err5xx = await api("/checkout", "POST", payload5xx, shopper.token, {
    "Idempotency-Key": key5xx,
  });
  assert.equal(err5xx.status, 503);
  assert.equal(err5xx.body.retryable, true);
  const yamBalAfter5xx = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: yam.id },
  });
  assert.equal(yamBalAfter5xx.reserved, 3); // hold kept active

  // Replaying 5xx-failed checkout returns 503 retryable (not 201 with authorizationUrl: null)
  const replay5xx = await api("/checkout", "POST", payload5xx, shopper.token, {
    "Idempotency-Key": key5xx,
  });
  assert.equal(replay5xx.status, 503);
  assert.equal(replay5xx.body.retryable, true);
  assert.equal(replay5xx.body.orderId, err5xx.body.orderId);
});

test("E03-REQ-02: inline address creates immutable snapshot and optionally saves new default address", async () => {
  const shopper = await createCustomer("req02");
  const item = await createProduct({
    name: "Tomatoes",
    priceKobo: 50_000,
    inventoryMode: "PREPACKED",
    basePortionSize: 1,
    portionUnit: "basket",
    onHand: 20,
  });

  // Inline with saveAddress: true + isDefault: true
  const savedRes = await api(
    "/checkout",
    "POST",
    {
      address: {
        label: "Ikeja Flat",
        address: "8 Isaac John Street",
        city: "Ikeja",
        state: "Lagos",
        zip: "100271",
        isDefault: true,
      },
      saveAddress: true,
      items: [{ productId: item.id, portions: 1 }],
    },
    shopper.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(savedRes.status, 201);
  const savedAddressId = savedRes.body.order.addressId as string;
  assert.ok(savedAddressId);
  assert.equal(savedRes.body.order.shippingAddress.address, "8 Isaac John Street");

  // Edit the saved address afterwards -> order snapshot must stay immutable
  const patchRes = await api(
    `/addresses/${savedAddressId}`,
    "PATCH",
    { address: "99 Updated Street" },
    shopper.token,
  );
  assert.equal(patchRes.status, 200);
  const orderAfterPatch = await api(`/orders/${savedRes.body.order.id}`, "GET", undefined, shopper.token);
  assert.equal(orderAfterPatch.status, 200);
  assert.equal(orderAfterPatch.body.order.shippingAddress.address, "8 Isaac John Street");

  // Inline with saveAddress: false -> no new address row created
  const countBefore = await prisma.address.count({ where: { userId: shopper.user.id } });
  const oneTimeRes = await api(
    "/checkout",
    "POST",
    {
      address: {
        label: "Friend House",
        address: "12 Allen Avenue",
        city: "Ikeja",
        state: "Lagos",
        zip: "100272",
      },
      saveAddress: false,
      items: [{ productId: item.id, portions: 1 }],
    },
    shopper.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(oneTimeRes.status, 201);
  assert.equal(oneTimeRes.body.order.addressId, null);
  const countAfter = await prisma.address.count({ where: { userId: shopper.user.id } });
  assert.equal(countAfter, countBefore);

  // Both addressId and address -> 400
  const bothRes = await api(
    "/checkout",
    "POST",
    {
      addressId: savedAddressId,
      address: {
        label: "Both",
        address: "1 Road",
        city: "Lagos",
        state: "Lagos",
        zip: "100001",
      },
      items: [{ productId: item.id, portions: 1 }],
    },
    shopper.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(bothRes.status, 400);

  // Neither addressId nor address -> 400
  const neitherRes = await api(
    "/checkout",
    "POST",
    { items: [{ productId: item.id, portions: 1 }] },
    shopper.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(neitherRes.status, 400);
});

test("E03-REQ-03: unowned address, inactive product, and stock shortfall leave zero orders and unchanged reserved stock", async () => {
  const owner = await createCustomer("req03-owner");
  const other = await createCustomer("req03-other");

  const ownerAddr = await api(
    "/addresses",
    "POST",
    { label: "Home", address: "1 Main St", city: "Lagos", state: "Lagos", zip: "100001" },
    owner.token,
  );
  const otherAddr = await api(
    "/addresses",
    "POST",
    { label: "Other", address: "2 Side St", city: "Lagos", state: "Lagos", zip: "100002" },
    other.token,
  );

  const activeProd = await createProduct({
    name: "Limited Pepper",
    priceKobo: 40_000,
    inventoryMode: "PREPACKED",
    basePortionSize: 1,
    portionUnit: "pack",
    onHand: 2,
  });
  const inactiveProd = await createProduct({
    name: "Archived Pepper",
    priceKobo: 40_000,
    inventoryMode: "PREPACKED",
    basePortionSize: 1,
    portionUnit: "pack",
    onHand: 10,
    isActive: false,
  });

  // Unowned addressId -> 404
  const unownedRes = await api(
    "/checkout",
    "POST",
    { addressId: otherAddr.body.address.id, items: [{ productId: activeProd.id, portions: 1 }] },
    owner.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(unownedRes.status, 404);

  // Inactive product -> 404
  const inactiveRes = await api(
    "/checkout",
    "POST",
    { addressId: ownerAddr.body.address.id, items: [{ productId: inactiveProd.id, portions: 1 }] },
    owner.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(inactiveRes.status, 404);

  // Shortfall -> 409
  const shortfallRes = await api(
    "/checkout",
    "POST",
    { addressId: ownerAddr.body.address.id, items: [{ productId: activeProd.id, portions: 3 }] },
    owner.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(shortfallRes.status, 409);

  // Verify zero orders created and reserved still 0
  assert.equal(await prisma.order.count({ where: { userId: owner.user.id } }), 0);
  const bal = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: activeProd.id } });
  assert.equal(bal.reserved, 0);

  // Concurrent checkouts for the last 2 units: only one succeeds, the other gets 409
  const [c1, c2] = await Promise.all([
    api(
      "/checkout",
      "POST",
      { addressId: ownerAddr.body.address.id, items: [{ productId: activeProd.id, portions: 2 }] },
      owner.token,
      { "Idempotency-Key": randomUUID() },
    ),
    api(
      "/checkout",
      "POST",
      { addressId: otherAddr.body.address.id, items: [{ productId: activeProd.id, portions: 2 }] },
      other.token,
      { "Idempotency-Key": randomUUID() },
    ),
  ]);
  assert.deepEqual([c1.status, c2.status].sort(), [201, 409]);
  const balAfterRace = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: activeProd.id },
  });
  assert.equal(balAfterRace.reserved, 2);
  assert.equal(balAfterRace.onHand, 2);
});

test("E03-REQ-04, E03-REQ-05 & E03-REQ-06: signed webhook deduplicates, verified payment commits stock once, forged/mismatched rejected", async () => {
  const shopper = await createCustomer("req04-06");
  const addr = await api(
    "/addresses",
    "POST",
    { label: "Home", address: "5 Victoria Island", city: "Lagos", state: "Lagos", zip: "106104" },
    shopper.token,
  );
  const prod = await createProduct({
    name: "Plantain",
    priceKobo: 120_000,
    inventoryMode: "PREPACKED",
    basePortionSize: 1,
    portionUnit: "bunch",
    onHand: 10,
  });

  const checkout = await api(
    "/checkout",
    "POST",
    { addressId: addr.body.address.id, items: [{ productId: prod.id, portions: 3 }] },
    shopper.token,
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(checkout.status, 201);
  const orderId = checkout.body.order.id as string;
  const reference = checkout.body.paymentAttempt.reference as string;
  const totalKobo = checkout.body.order.totalKobo as number;

  // E03-REQ-06a: Forged signature -> 401 and 0 PaymentEvent rows
  const forgedEventKey = `evt_forged_${randomUUID()}`;
  const forgedBody = JSON.stringify({
    event: "charge.success",
    data: { id: forgedEventKey, reference, amount: totalKobo, currency: "NGN" },
  });
  const forgedRes = await fetch(`${baseUrl}/payments/paystack/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": signWebhook(forgedBody, "wrong-secret"),
    },
    body: forgedBody,
  });
  assert.equal(forgedRes.status, 401);
  assert.equal(
    await prisma.paymentEvent.count({ where: { providerEventKey: forgedEventKey } }),
    0,
  );

  // E03-REQ-06b: Signed webhook with Paystack verify amount mismatch -> IGNORED, order stays PENDING
  const mismatchEventKey = `evt_mismatch_${randomUUID()}`;
  createdEventKeys.push(mismatchEventKey);
  const mismatchBody = JSON.stringify({
    event: "charge.success",
    data: { id: mismatchEventKey, reference, amount: totalKobo, currency: "NGN" },
  });
  const mismatchHook = await fetch(`${baseUrl}/payments/paystack/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": signWebhook(mismatchBody),
    },
    body: mismatchBody,
  });
  assert.equal(mismatchHook.status, 200);
  const mismatchEvt = await prisma.paymentEvent.findFirstOrThrow({
    where: { providerEventKey: mismatchEventKey },
  });

  verifyOverrides.set(reference, {
    statusCode: 200,
    body: {
      status: true,
      data: { status: "success", reference, amount: totalKobo - 100, currency: "NGN" },
    },
  });
  const mismatchResult = await verifyAndConfirmPaystackEvent(mismatchEvt.id);
  assert.equal(mismatchResult.outcome, "IGNORED");
  const mismatchEvtAfter = await prisma.paymentEvent.findUniqueOrThrow({
    where: { id: mismatchEvt.id },
  });
  assert.equal(mismatchEvtAfter.processingStatus, PaymentEventStatus.IGNORED);
  const orderStillPending = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  assert.equal(orderStillPending.paymentStatus, "PENDING");
  assert.equal(orderStillPending.fulfillmentStatus, "AWAITING_PAYMENT");
  verifyOverrides.delete(reference);

  // E03-REQ-04: Valid signed webhook persisted once, duplicate returns 200 with no second row
  const validEventKey = `evt_valid_${randomUUID()}`;
  createdEventKeys.push(validEventKey);
  const validBody = JSON.stringify({
    event: "charge.success",
    data: { id: validEventKey, reference, amount: totalKobo, currency: "NGN" },
  });
  const validSig = signWebhook(validBody);

  const hook1 = await fetch(`${baseUrl}/payments/paystack/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": validSig },
    body: validBody,
  });
  assert.equal(hook1.status, 200);
  assert.deepEqual(await hook1.json(), { received: true });

  const hook2 = await fetch(`${baseUrl}/payments/paystack/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": validSig },
    body: validBody,
  });
  assert.equal(hook2.status, 200);
  assert.equal(
    await prisma.paymentEvent.count({ where: { providerEventKey: validEventKey } }),
    1,
  );

  // E03-REQ-05: Worker verifies and commits order + stock once
  const validEvt = await prisma.paymentEvent.findFirstOrThrow({
    where: { providerEventKey: validEventKey },
  });
  const confirmResult = await verifyAndConfirmPaystackEvent(validEvt.id);
  assert.equal(confirmResult.outcome, "CONFIRMED");

  const orderPaid = await api(`/orders/${orderId}`, "GET", undefined, shopper.token);
  assert.equal(orderPaid.status, 200);
  assert.equal(orderPaid.body.order.paymentStatus, "PAID");
  assert.equal(orderPaid.body.order.fulfillmentStatus, "CONFIRMED");
  assert.equal(orderPaid.body.order.nextAction, "TRACK_ORDER");
  assert.ok(orderPaid.body.order.paidAt);

  const balCommitted = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: prod.id },
  });
  assert.equal(balCommitted.onHand, 7);
  assert.equal(balCommitted.reserved, 0);
  const prodCommitted = await prisma.product.findUniqueOrThrow({ where: { id: prod.id } });
  assert.equal(prodCommitted.stock, 7);

  // Second distinct webhook event for same already-PAID order exits idempotently with 0 extra deduction
  const secondEventKey = `evt_second_${randomUUID()}`;
  createdEventKeys.push(secondEventKey);
  const secondBody = JSON.stringify({
    event: "charge.success",
    data: { id: secondEventKey, reference, amount: totalKobo, currency: "NGN" },
  });
  await fetch(`${baseUrl}/payments/paystack/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": signWebhook(secondBody),
    },
    body: secondBody,
  });
  const secondEvt = await prisma.paymentEvent.findFirstOrThrow({
    where: { providerEventKey: secondEventKey },
  });
  const replayConfirm = await verifyAndConfirmPaystackEvent(secondEvt.id);
  assert.equal(replayConfirm.outcome, "ALREADY_PAID");
  const balAfterSecond = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { productId: prod.id },
  });
  assert.equal(balAfterSecond.onHand, 7);
  assert.equal(balAfterSecond.reserved, 0);

  // GET /api/orders returns shopper's order list
  const listRes = await api("/orders", "GET", undefined, shopper.token);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.orders.length, 1);
  assert.equal(listRes.body.orders[0].id, orderId);
});
