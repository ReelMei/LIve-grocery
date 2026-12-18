import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import bcrypt from "bcrypt";
import { FulfillmentStatus, PaymentStatus } from "../generated/prisma/client.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database");
process.env.DATABASE_URL = databaseUrl;

const jwtSecret = randomUUID();
const runId = randomUUID().slice(0, 8);
const adminEmail = `dispatch-admin-${runId}@example.com`;
const adminPassword = "admin-password-123";
const customer1Email = `dispatch-cust1-${runId}@example.com`;
const customer2Email = `dispatch-cust2-${runId}@example.com`;
const courier1Email = `dispatch-courier1-${runId}@example.com`;
const courier2Email = `dispatch-courier2-${runId}@example.com`;
const inactiveCourierEmail = `dispatch-inactive-${runId}@example.com`;
const courierPassword = "courier-password-123";

process.env.JWT_SECRET = jwtSecret;
process.env.ADMIN_EMAILS = adminEmail;
delete process.env.INNGEST_EVENT_KEY;

const [{ app }, { prisma }] = await Promise.all([
  import("../server.js"),
  import("../config/prisma.js"),
]);

const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address === "object");
const baseUrl = `http://127.0.0.1:${address.port}`;

async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => null)) as Record<string, any> | null;
  return { status: res.status, data };
}

let adminUserId = "";
let adminToken = "";
let customer1Id = "";
let customer1Token = "";
let customer2Id = "";
let customer2Token = "";
let courier1Id = "";
let courier1Token = "";
let courier2Id = "";
let courier2Token = "";
let inactiveCourierId = "";
const createdOrderIds: string[] = [];

async function seedOrder(params: {
  userId: string;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
}) {
  const now = new Date();
  const order = await prisma.order.create({
    data: {
      userId: params.userId,
      shippingAddress: {
        label: "Home",
        address: "12 Marina Way",
        city: "Lagos",
        state: "Lagos",
        zip: "100001",
        lat: null,
        lng: null,
      },
      currency: "NGN",
      paymentMethod: "card",
      subtotalKobo: 250000,
      deliveryFeeKobo: 50000,
      taxKobo: 0,
      totalKobo: 300000,
      paymentStatus: params.paymentStatus,
      fulfillmentStatus: params.fulfillmentStatus,
      idempotencyKey: randomUUID(),
      requestFingerprint: randomUUID(),
      retryExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      paidAt: params.paymentStatus === PaymentStatus.PAID ? now : null,
      statusHistory: [
        {
          paymentStatus: params.paymentStatus,
          fulfillmentStatus: params.fulfillmentStatus,
          note: "Seeded for dispatch-delivery integration test.",
          timestamp: now.toISOString(),
        },
      ],
    },
  });
  createdOrderIds.push(order.id);
  return order;
}

before(async () => {
  const adminHash = await bcrypt.hash(adminPassword, 10);
  const adminUser = await prisma.user.create({
    data: { name: "Dispatch Admin", email: adminEmail, password: adminHash },
  });
  adminUserId = adminUser.id;

  const loginAdmin = await api("POST", "/api/auth/login", {
    body: { email: adminEmail, password: adminPassword },
  });
  assert.equal(loginAdmin.status, 200);
  adminToken = loginAdmin.data!.token;

  const reg1 = await api("POST", "/api/auth/register", {
    body: { name: "Customer One", email: customer1Email, password: "customer-password-123" },
  });
  assert.equal(reg1.status, 201);
  customer1Token = reg1.data!.token;
  customer1Id = reg1.data!.user.id;

  const reg2 = await api("POST", "/api/auth/register", {
    body: { name: "Customer Two", email: customer2Email, password: "customer-password-123" },
  });
  assert.equal(reg2.status, 201);
  customer2Token = reg2.data!.token;
  customer2Id = reg2.data!.user.id;

  // Provision 3 couriers via admin API
  const c1 = await api("POST", "/api/admin/couriers", {
    token: adminToken,
    body: {
      name: "Courier One",
      email: courier1Email,
      password: courierPassword,
      phone: "+2348011111111",
      vehicleType: "bike",
    },
  });
  assert.equal(c1.status, 201);
  courier1Id = c1.data!.courier.id;

  const c2 = await api("POST", "/api/admin/couriers", {
    token: adminToken,
    body: {
      name: "Courier Two",
      email: courier2Email,
      password: courierPassword,
      phone: "+2348022222222",
      vehicleType: "scooter",
    },
  });
  assert.equal(c2.status, 201);
  courier2Id = c2.data!.courier.id;

  const c3 = await api("POST", "/api/admin/couriers", {
    token: adminToken,
    body: {
      name: "Inactive Courier",
      email: inactiveCourierEmail,
      password: courierPassword,
      phone: "+2348033333333",
      vehicleType: "car",
    },
  });
  assert.equal(c3.status, 201);
  inactiveCourierId = c3.data!.courier.id;

  const deact = await api("PATCH", `/api/admin/couriers/${inactiveCourierId}`, {
    token: adminToken,
    body: { isActive: false },
  });
  assert.equal(deact.status, 200);

  // Login active couriers
  const loginC1 = await api("POST", "/api/auth/login", {
    body: { email: courier1Email, password: courierPassword, role: "courier" },
  });
  assert.equal(loginC1.status, 200);
  courier1Token = loginC1.data!.token;

  const loginC2 = await api("POST", "/api/auth/login", {
    body: { email: courier2Email, password: courierPassword, role: "courier" },
  });
  assert.equal(loginC2.status, 200);
  courier2Token = loginC2.data!.token;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (createdOrderIds.length > 0) {
    await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
  }
  await prisma.deliveryPartner.deleteMany({
    where: { id: { in: [courier1Id, courier2Id, inactiveCourierId].filter(Boolean) } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: [adminUserId, customer1Id, customer2Id].filter(Boolean) } },
  });
  await prisma.$disconnect();
});

test("E04-REQ-01 & E04-REQ-02: admin assignment eligibility, OTP generation, history, and OTP scoping", async () => {
  const unpaidOrder = await seedOrder({
    userId: customer1Id,
    paymentStatus: PaymentStatus.PENDING,
    fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
  });
  const reviewOrder = await seedOrder({
    userId: customer1Id,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
  });
  const eligibleOrder = await seedOrder({
    userId: customer1Id,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
  });

  // Ineligible orders -> 409
  const unpaidRes = await api("POST", `/api/orders/${unpaidOrder.id}/assign`, {
    token: adminToken,
    body: { courierId: courier1Id },
  });
  assert.equal(unpaidRes.status, 409);

  const reviewRes = await api("POST", `/api/orders/${reviewOrder.id}/assign`, {
    token: adminToken,
    body: { courierId: courier1Id },
  });
  assert.equal(reviewRes.status, 409);

  // Inactive courier -> 409; missing courier -> 400
  const inactiveRes = await api("POST", `/api/orders/${eligibleOrder.id}/assign`, {
    token: adminToken,
    body: { courierId: inactiveCourierId },
  });
  assert.equal(inactiveRes.status, 409);

  const missingRes = await api("POST", `/api/orders/${eligibleOrder.id}/assign`, {
    token: adminToken,
    body: { courierId: randomUUID() },
  });
  assert.equal(missingRes.status, 400);

  // Valid assignment -> 200
  const assignRes = await api("POST", `/api/orders/${eligibleOrder.id}/assign`, {
    token: adminToken,
    body: { courierId: courier1Id },
  });
  assert.equal(assignRes.status, 200);
  assert.equal(assignRes.data!.order.fulfillmentStatus, "ASSIGNED");
  assert.equal(assignRes.data!.order.deliveryPartner.id, courier1Id);
  assert.equal("deliveryOtp" in assignRes.data!.order, false);
  const lastHistory = assignRes.data!.order.statusHistory.at(-1);
  assert.equal(lastHistory.fulfillmentStatus, "ASSIGNED");
  assert.equal(lastHistory.actor.role, "admin");
  assert.equal(lastHistory.actor.id, adminUserId);

  // Already assigned -> 409
  const duplicateAssign = await api("POST", `/api/orders/${eligibleOrder.id}/assign`, {
    token: adminToken,
    body: { courierId: courier2Id },
  });
  assert.equal(duplicateAssign.status, 409);

  // Admin GET /orders/:id and GET /orders/all omit deliveryOtp
  const adminGet = await api("GET", `/api/orders/${eligibleOrder.id}`, { token: adminToken });
  assert.equal(adminGet.status, 200);
  assert.equal("deliveryOtp" in adminGet.data!.order, false);

  const adminList = await api("GET", "/api/orders/all", { token: adminToken });
  assert.equal(adminList.status, 200);
  const foundInList = adminList.data!.orders.find((o: any) => o.id === eligibleOrder.id);
  assert.ok(foundInList);
  assert.equal("deliveryOtp" in foundInList, false);

  // Owning customer sees 6-digit deliveryOtp; other customer gets 404
  const ownerGet = await api("GET", `/api/orders/${eligibleOrder.id}`, { token: customer1Token });
  assert.equal(ownerGet.status, 200);
  assert.match(ownerGet.data!.order.deliveryOtp, /^\d{6}$/);

  const otherGet = await api("GET", `/api/orders/${eligibleOrder.id}`, { token: customer2Token });
  assert.equal(otherGet.status, 404);
});

test("E04-REQ-04, E04-REQ-05, E04-REQ-06, E04-REQ-07: courier isolation, sequential progression, OTP lockout & completion", async () => {
  const order1 = await seedOrder({
    userId: customer1Id,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
  });
  const order2 = await seedOrder({
    userId: customer2Id,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
  });

  // Assign order1 -> courier1, order2 -> courier2
  assert.equal(
    (await api("POST", `/api/orders/${order1.id}/assign`, { token: adminToken, body: { courierId: courier1Id } })).status,
    200,
  );
  assert.equal(
    (await api("POST", `/api/orders/${order2.id}/assign`, { token: adminToken, body: { courierId: courier2Id } })).status,
    200,
  );

  // Non-courier tokens rejected with 403
  assert.equal((await api("GET", "/api/courier/orders", { token: customer1Token })).status, 403);
  assert.equal((await api("GET", "/api/courier/orders", { token: adminToken })).status, 403);

  // Courier listing isolation & no OTP leakage
  const c1List = await api("GET", "/api/courier/orders", { token: courier1Token });
  assert.equal(c1List.status, 200);
  assert.ok(c1List.data!.orders.some((o: any) => o.id === order1.id));
  assert.equal(c1List.data!.orders.some((o: any) => o.id === order2.id), false);
  for (const o of c1List.data!.orders) {
    assert.equal("deliveryOtp" in o, false);
  }

  // Unassigned courier gets 403
  assert.equal(
    (await api("POST", `/api/courier/orders/${order1.id}/accept`, { token: courier2Token })).status,
    403,
  );
  assert.equal(
    (
      await api("PATCH", `/api/courier/orders/${order1.id}/status`, {
        token: courier2Token,
        body: { fulfillmentStatus: "PACKED" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await api("POST", `/api/courier/orders/${order1.id}/verify-otp`, {
        token: courier2Token,
        body: { otp: "123456" },
      })
    ).status,
    403,
  );

  // Cannot advance before accepting or skip stages
  assert.equal(
    (
      await api("PATCH", `/api/courier/orders/${order1.id}/status`, {
        token: courier1Token,
        body: { fulfillmentStatus: "PACKED" },
      })
    ).status,
    409,
  );

  // Accept order1
  const acceptRes = await api("POST", `/api/courier/orders/${order1.id}/accept`, {
    token: courier1Token,
  });
  assert.equal(acceptRes.status, 200);
  assert.ok(acceptRes.data!.order.courierAcceptedAt);
  assert.equal(acceptRes.data!.order.statusHistory.at(-1).actor.role, "courier");

  // Re-accept fails with 409
  assert.equal(
    (await api("POST", `/api/courier/orders/${order1.id}/accept`, { token: courier1Token })).status,
    409,
  );

  // Cannot skip directly to OUT_FOR_DELIVERY
  assert.equal(
    (
      await api("PATCH", `/api/courier/orders/${order1.id}/status`, {
        token: courier1Token,
        body: { fulfillmentStatus: "OUT_FOR_DELIVERY" },
      })
    ).status,
    409,
  );

  // Cannot set DELIVERED via status endpoint
  assert.equal(
    (
      await api("PATCH", `/api/courier/orders/${order1.id}/status`, {
        token: courier1Token,
        body: { fulfillmentStatus: "DELIVERED" },
      })
    ).status,
    400,
  );

  // Advance PACKED -> OUT_FOR_DELIVERY
  const packedRes = await api("PATCH", `/api/courier/orders/${order1.id}/status`, {
    token: courier1Token,
    body: { fulfillmentStatus: "PACKED" },
  });
  assert.equal(packedRes.status, 200);
  assert.equal(packedRes.data!.order.fulfillmentStatus, "PACKED");
  assert.equal("deliveryOtp" in packedRes.data!.order, false);

  const outRes = await api("PATCH", `/api/courier/orders/${order1.id}/status`, {
    token: courier1Token,
    body: { fulfillmentStatus: "OUT_FOR_DELIVERY" },
  });
  assert.equal(outRes.status, 200);
  assert.equal(outRes.data!.order.fulfillmentStatus, "OUT_FOR_DELIVERY");

  // Fetch customer's active OTP
  const custOrder = await api("GET", `/api/orders/${order1.id}`, { token: customer1Token });
  const realOtp = custOrder.data!.order.deliveryOtp as string;
  assert.match(realOtp, /^\d{6}$/);
  const wrongOtp = realOtp === "000000" ? "999999" : "000000";

  // 4 wrong OTP attempts -> 400
  for (let i = 1; i <= 4; i++) {
    const res = await api("POST", `/api/courier/orders/${order1.id}/verify-otp`, {
      token: courier1Token,
      body: { otp: wrongOtp },
    });
    assert.equal(res.status, 400);
  }

  // 5th wrong OTP attempt -> 429 lockout
  const fifthWrong = await api("POST", `/api/courier/orders/${order1.id}/verify-otp`, {
    token: courier1Token,
    body: { otp: wrongOtp },
  });
  assert.equal(fifthWrong.status, 429);

  // Even the real OTP is rejected with 429 while locked
  const lockedRetry = await api("POST", `/api/courier/orders/${order1.id}/verify-otp`, {
    token: courier1Token,
    body: { otp: realOtp },
  });
  assert.equal(lockedRetry.status, 429);

  // Expire lockout in DB to verify real OTP succeeds and clears OTP
  await prisma.order.update({
    where: { id: order1.id },
    data: { otpLockedUntil: new Date(Date.now() - 1000) },
  });

  const verifyOk = await api("POST", `/api/courier/orders/${order1.id}/verify-otp`, {
    token: courier1Token,
    body: { otp: realOtp },
  });
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.data!.order.fulfillmentStatus, "DELIVERED");
  assert.ok(verifyOk.data!.order.deliveredAt);
  assert.equal("deliveryOtp" in verifyOk.data!.order, false);
  assert.equal(verifyOk.data!.order.statusHistory.at(-1).actor.role, "courier");

  // Reusing OTP after DELIVERED -> 409
  const reuseRes = await api("POST", `/api/courier/orders/${order1.id}/verify-otp`, {
    token: courier1Token,
    body: { otp: realOtp },
  });
  assert.equal(reuseRes.status, 409);

  // Post-delivery customer read omits deliveryOtp
  const postDeliveryCust = await api("GET", `/api/orders/${order1.id}`, { token: customer1Token });
  assert.equal(postDeliveryCust.status, 200);
  assert.equal(postDeliveryCust.data!.order.fulfillmentStatus, "DELIVERED");
  assert.equal("deliveryOtp" in postDeliveryCust.data!.order, false);
});

test("E04-REQ-08: admin PUT /api/orders/:id/status guards against DELIVERED, CANCELLED, and invalid jumps", async () => {
  const confirmedOrder = await seedOrder({
    userId: customer1Id,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
  });
  const reviewOrder = await seedOrder({
    userId: customer1Id,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
  });

  const toDelivered = await api("PUT", `/api/orders/${confirmedOrder.id}/status`, {
    token: adminToken,
    body: { fulfillmentStatus: "DELIVERED" },
  });
  assert.equal(toDelivered.status, 400);

  const toCancelled = await api("PUT", `/api/orders/${confirmedOrder.id}/status`, {
    token: adminToken,
    body: { fulfillmentStatus: "CANCELLED" },
  });
  assert.equal(toCancelled.status, 400);

  const invalidJump = await api("PUT", `/api/orders/${confirmedOrder.id}/status`, {
    token: adminToken,
    body: { fulfillmentStatus: "OUT_FOR_DELIVERY" },
  });
  assert.equal(invalidJump.status, 409);

  // ADMIN_REVIEW (PAID) -> CONFIRMED is permitted
  const resolveReview = await api("PUT", `/api/orders/${reviewOrder.id}/status`, {
    token: adminToken,
    body: { fulfillmentStatus: "CONFIRMED", note: "Stock verified by ops" },
  });
  assert.equal(resolveReview.status, 200);
  assert.equal(resolveReview.data!.order.fulfillmentStatus, "CONFIRMED");
  assert.equal(resolveReview.data!.order.statusHistory.at(-1).actor.role, "admin");
});

test("E04-REQ-03: deactivated or stale-session courier JWT is rejected immediately with 401", async () => {
  // Deactivate courier2 -> existing JWT immediately fails with 401
  const deact = await api("PATCH", `/api/admin/couriers/${courier2Id}`, {
    token: adminToken,
    body: { isActive: false },
  });
  assert.equal(deact.status, 200);

  const listAfterDeact = await api("GET", "/api/courier/orders", { token: courier2Token });
  assert.equal(listAfterDeact.status, 401);

  // Reactivate courier2 -> old JWT still has stale sessionVersion -> still 401
  const react = await api("PATCH", `/api/admin/couriers/${courier2Id}`, {
    token: adminToken,
    body: { isActive: true },
  });
  assert.equal(react.status, 200);

  const listStaleVersion = await api("GET", "/api/courier/orders", { token: courier2Token });
  assert.equal(listStaleVersion.status, 401);

  // Fresh login gets updated sessionVersion -> 200
  const freshLogin = await api("POST", "/api/auth/login", {
    body: { email: courier2Email, password: courierPassword, role: "courier" },
  });
  assert.equal(freshLogin.status, 200);

  const listFresh = await api("GET", "/api/courier/orders", { token: freshLogin.data!.token });
  assert.equal(listFresh.status, 200);
});
