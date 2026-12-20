import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import bcrypt from "bcrypt";
import {
  FulfillmentStatus,
  InventoryMode,
  PaymentAttemptStatus,
  PaymentStatus,
} from "../generated/prisma/client.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database");
process.env.DATABASE_URL = databaseUrl;

const jwtSecret = randomUUID();
const runId = randomUUID().slice(0, 8);
const adminEmail = `admin-ops-admin-${runId}@example.com`;
const adminPassword = "admin-password-123";
const customerEmail = `admin-ops-cust-${runId}@example.com`;
const customerPassword = "customer-password-123";
const courierEmail = `admin-ops-courier-${runId}@example.com`;
const courierPassword = "courier-password-123";

process.env.JWT_SECRET = jwtSecret;
process.env.ADMIN_EMAILS = adminEmail;
delete process.env.INNGEST_EVENT_KEY;

const [{ app }, { prisma }, { computeAvailablePortions, summarizeStockWarnings }] =
  await Promise.all([
    import("../server.js"),
    import("../config/prisma.js"),
    import("../controllers/adminController.js"),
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
let customerId = "";
let customerToken = "";
let courierId = "";
let courierToken = "";
let categoryId = "";
const createdProductIds: string[] = [];
const createdOrderIds: string[] = [];
const createdExtraUserIds: string[] = [];

async function seedProduct(params: {
  name: string;
  isActive: boolean;
  basePortionSize: number;
  onHand: number;
  reserved: number;
  inventoryMode?: InventoryMode;
}) {
  const product = await prisma.product.create({
    data: {
      name: params.name,
      sku: `ADM-OPS-${runId}-${randomUUID().slice(0, 6)}`,
      description: "Seeded for admin-operations integration test",
      price: 1500,
      priceKobo: 150000,
      image: "https://example.com/item.png",
      category: `Admin Ops Cat ${runId}`,
      categoryId,
      unit: "pack",
      inventoryMode: params.inventoryMode ?? InventoryMode.PREPACKED,
      basePortionSize: params.basePortionSize,
      portionUnit: params.inventoryMode === InventoryMode.BULK ? "g" : "pack",
      stock: Math.max(0, params.onHand - params.reserved),
      isActive: params.isActive,
      inventoryBalance: {
        create: {
          onHand: params.onHand,
          reserved: params.reserved,
        },
      },
    },
  });
  createdProductIds.push(product.id);
  return product;
}

async function seedOrder(params: {
  userId: string;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  totalKobo?: number;
  deliveryPartnerId?: string | null;
  deliveryOtp?: string | null;
  adminReviewReason?: string | null;
  createdAt?: Date;
  paymentAttempts?: Array<{
    reference: string;
    amountKobo: number;
    status: PaymentAttemptStatus;
    provider?: string;
    providerStatus?: string | null;
    failureReason?: string | null;
    verifiedAt?: Date | null;
    createdAt?: Date;
  }>;
}) {
  const createdAt = params.createdAt ?? new Date();
  const totalKobo = params.totalKobo ?? 350000;
  const order = await prisma.order.create({
    data: {
      userId: params.userId,
      shippingAddress: {
        label: "Home",
        address: "10 Broad Street",
        city: "Lagos",
        state: "Lagos",
        zip: "100001",
        lat: null,
        lng: null,
      },
      currency: "NGN",
      paymentMethod: "card",
      subtotalKobo: totalKobo - 50000,
      deliveryFeeKobo: 50000,
      taxKobo: 0,
      totalKobo,
      paymentStatus: params.paymentStatus,
      fulfillmentStatus: params.fulfillmentStatus,
      idempotencyKey: randomUUID(),
      requestFingerprint: randomUUID(),
      retryExpiresAt: new Date(createdAt.getTime() + 24 * 60 * 60 * 1000),
      paidAt: params.paymentStatus === PaymentStatus.PAID ? createdAt : null,
      adminReviewReason: params.adminReviewReason ?? null,
      deliveryPartnerId: params.deliveryPartnerId ?? null,
      assignedAt: params.deliveryPartnerId ? createdAt : null,
      deliveryOtp: params.deliveryOtp ?? "",
      createdAt,
      statusHistory: [
        {
          paymentStatus: params.paymentStatus,
          fulfillmentStatus: params.fulfillmentStatus,
          note: "Seeded for admin-operations integration test.",
          timestamp: createdAt.toISOString(),
        },
      ],
      ...(params.paymentAttempts && params.paymentAttempts.length > 0
        ? {
            paymentAttempts: {
              create: params.paymentAttempts.map((attempt) => ({
                idempotencyKey: randomUUID(),
                requestFingerprint: randomUUID(),
                provider: attempt.provider ?? "PAYSTACK",
                reference: attempt.reference,
                amountKobo: attempt.amountKobo,
                currency: "NGN",
                status: attempt.status,
                providerStatus: attempt.providerStatus ?? null,
                failureReason: attempt.failureReason ?? null,
                reconcileUntil: new Date(createdAt.getTime() + 24 * 60 * 60 * 1000),
                verifiedAt: attempt.verifiedAt ?? null,
                createdAt: attempt.createdAt ?? createdAt,
              })),
            },
          }
        : {}),
    },
  });
  createdOrderIds.push(order.id);
  return order;
}

before(async () => {
  const adminHash = await bcrypt.hash(adminPassword, 10);
  const adminUser = await prisma.user.create({
    data: { name: "Admin Ops User", email: adminEmail, password: adminHash },
  });
  adminUserId = adminUser.id;

  const loginAdmin = await api("POST", "/api/auth/login", {
    body: { email: adminEmail, password: adminPassword },
  });
  assert.equal(loginAdmin.status, 200);
  adminToken = loginAdmin.data!.token;

  const regCust = await api("POST", "/api/auth/register", {
    body: { name: "Admin Ops Customer", email: customerEmail, password: customerPassword },
  });
  assert.equal(regCust.status, 201);
  customerId = regCust.data!.user.id;
  customerToken = regCust.data!.token;

  const createdCourier = await api("POST", "/api/admin/couriers", {
    token: adminToken,
    body: {
      name: "Admin Ops Courier",
      email: courierEmail,
      phone: "08011112222",
      password: courierPassword,
      vehicleType: "bike",
    },
  });
  assert.equal(createdCourier.status, 201);
  courierId = createdCourier.data!.courier.id;

  const loginCourier = await api("POST", "/api/auth/login", {
    body: { email: courierEmail, password: courierPassword, role: "courier" },
  });
  assert.equal(loginCourier.status, 200);
  courierToken = loginCourier.data!.token;

  const category = await prisma.category.create({
    data: {
      name: `Admin Ops Cat ${runId}`,
      slug: `admin-ops-cat-${runId}`,
      description: "Category for admin-operations integration tests",
      image: "https://example.com/cat.png",
    },
  });
  categoryId = category.id;
});

after(async () => {
  if (createdOrderIds.length > 0) {
    await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
  }
  if (createdProductIds.length > 0) {
    await prisma.product.deleteMany({ where: { id: { in: createdProductIds } } });
  }
  if (categoryId) {
    await prisma.category.deleteMany({ where: { id: categoryId } });
  }
  if (courierId) {
    await prisma.deliveryPartner.deleteMany({ where: { id: courierId } });
  }
  const userIds = [adminUserId, customerId, ...createdExtraUserIds].filter(Boolean);
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
  server.close();
});

test("E05-REQ-01 & INV-1: /api/admin/dashboard and /api/admin/orders enforce 401/403 access control", async () => {
  for (const path of ["/api/admin/dashboard", "/api/admin/orders"]) {
    const noToken = await api("GET", path);
    assert.equal(noToken.status, 401, `${path} without token should return 401`);
    assert.equal(typeof noToken.data?.message, "string");

    const badToken = await api("GET", path, { token: "not-a-valid-jwt" });
    assert.equal(badToken.status, 401, `${path} with invalid token should return 401`);
    assert.equal(typeof badToken.data?.message, "string");

    const custRes = await api("GET", path, { token: customerToken });
    assert.equal(custRes.status, 403, `${path} as customer should return 403`);
    assert.equal(typeof custRes.data?.message, "string");

    const courierRes = await api("GET", path, { token: courierToken });
    assert.equal(courierRes.status, 403, `${path} as courier should return 403`);
    assert.equal(typeof courierRes.data?.message, "string");
  }
});

test("INV-2: stock-warning helper computes available portions and low/out-of-stock thresholds", () => {
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.BULK,
      basePortionSize: 100,
      inventoryBalance: { onHand: 100, reserved: 100 },
    }),
    0,
  );
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.BULK,
      basePortionSize: 50,
      inventoryBalance: { onHand: 40, reserved: 0 },
    }),
    0,
  );
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.BULK,
      basePortionSize: 100,
      inventoryBalance: { onHand: 600, reserved: 100 },
    }),
    5,
  );
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.BULK,
      basePortionSize: 100,
      inventoryBalance: { onHand: 600, reserved: 0 },
    }),
    6,
  );
  // PREPACKED stores pack counts directly; basePortionSize is pack weight/volume
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.PREPACKED,
      basePortionSize: 500,
      inventoryBalance: { onHand: 10, reserved: 0 },
    }),
    10,
  );
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.PREPACKED,
      basePortionSize: 500,
      inventoryBalance: { onHand: 4, reserved: 1 },
    }),
    3,
  );
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.PREPACKED,
      basePortionSize: 500,
      inventoryBalance: { onHand: 2, reserved: 2 },
    }),
    0,
  );
  assert.equal(
    computeAvailablePortions({
      inventoryMode: InventoryMode.PREPACKED,
      basePortionSize: 1,
      inventoryBalance: null,
    }),
    0,
  );

  const summary = summarizeStockWarnings([
    { inventoryMode: InventoryMode.BULK, basePortionSize: 100, inventoryBalance: { onHand: 100, reserved: 100 } }, // 0 -> OOS
    { inventoryMode: InventoryMode.BULK, basePortionSize: 50, inventoryBalance: { onHand: 40, reserved: 0 } }, // 0 -> OOS
    { inventoryMode: InventoryMode.BULK, basePortionSize: 100, inventoryBalance: { onHand: 600, reserved: 100 } }, // 5 -> low
    { inventoryMode: InventoryMode.PREPACKED, basePortionSize: 500, inventoryBalance: { onHand: 3, reserved: 0 } }, // 3 packs -> low
    { inventoryMode: InventoryMode.PREPACKED, basePortionSize: 500, inventoryBalance: { onHand: 10, reserved: 0 } }, // 10 packs -> healthy
    { inventoryMode: InventoryMode.BULK, basePortionSize: 100, inventoryBalance: { onHand: 600, reserved: 0 } }, // 6 -> healthy
  ]);
  assert.deepEqual(summary, { outOfStockCount: 2, lowStockCount: 2 });
});

test("E05-REQ-02, INV-2, INV-3: GET /api/admin/dashboard returns live persisted metrics, stock/exception counts, and max 10 recent NGN orders without deliveryOtp", async () => {
  const baselineRes = await api("GET", "/api/admin/dashboard", { token: adminToken });
  assert.equal(baselineRes.status, 200);
  const baselineStats = baselineRes.data!.stats;

  // Seed 1 extra persisted user so stats.totalUsers proves a live +1 DB delta
  const extraUserPasswordHash = await bcrypt.hash("extra-user-password", 10);
  const extraUser = await prisma.user.create({
    data: {
      name: `Dashboard Count User ${runId}`,
      email: `admin-ops-extra-${runId}@example.com`,
      password: extraUserPasswordHash,
      phone: "08033334444",
    },
  });
  createdExtraUserIds.push(extraUser.id);

  // Seed active & inactive products (BULK + PREPACKED with basePortionSize > 1)
  await seedProduct({
    name: `OOS Reserved ${runId}`,
    isActive: true,
    basePortionSize: 100,
    onHand: 100,
    reserved: 100,
    inventoryMode: InventoryMode.BULK,
  });
  await seedProduct({
    name: `OOS Partial ${runId}`,
    isActive: true,
    basePortionSize: 50,
    onHand: 40,
    reserved: 0,
    inventoryMode: InventoryMode.BULK,
  });
  await seedProduct({
    name: `Low Stock Boundary ${runId}`,
    isActive: true,
    basePortionSize: 100,
    onHand: 600,
    reserved: 100,
    inventoryMode: InventoryMode.BULK,
  });
  await seedProduct({
    name: `Healthy Stock ${runId}`,
    isActive: true,
    basePortionSize: 100,
    onHand: 600,
    reserved: 0,
    inventoryMode: InventoryMode.BULK,
  });
  // Active PREPACKED with basePortionSize > 1 and 10 packs on hand -> healthy (must NOT be miscounted as OOS/low)
  await seedProduct({
    name: `Prepacked Healthy ${runId}`,
    isActive: true,
    basePortionSize: 500,
    onHand: 10,
    reserved: 0,
    inventoryMode: InventoryMode.PREPACKED,
  });
  // Active PREPACKED with basePortionSize > 1 and 2 packs on hand -> low stock (+1 lowStock)
  await seedProduct({
    name: `Prepacked Low ${runId}`,
    isActive: true,
    basePortionSize: 500,
    onHand: 2,
    reserved: 0,
    inventoryMode: InventoryMode.PREPACKED,
  });
  // Inactive products must be excluded from stock warning counts while included in totalProducts
  await seedProduct({
    name: `Inactive OOS ${runId}`,
    isActive: false,
    basePortionSize: 1,
    onHand: 0,
    reserved: 0,
  });
  await seedProduct({
    name: `Inactive Low ${runId}`,
    isActive: false,
    basePortionSize: 1,
    onHand: 3,
    reserved: 0,
  });

  // Seed 11 orders with future timestamps so they are guaranteed to be the 10 newest
  const baseTime = Date.now() + 600_000;
  for (let i = 0; i < 7; i++) {
    await seedOrder({
      userId: customerId,
      paymentStatus: PaymentStatus.PENDING,
      fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
      totalKobo: 200000 + i * 10000,
      createdAt: new Date(baseTime + i * 1000),
    });
  }

  // Unpaid cancelled order must NOT count as a payment exception
  await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.EXPIRED,
    fulfillmentStatus: FulfillmentStatus.CANCELLED,
    totalKobo: 405000,
    createdAt: new Date(baseTime + 7500),
  });

  const adminReviewOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
    totalKobo: 410000,
    createdAt: new Date(baseTime + 8000),
  });

  const paidCancelledOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CANCELLED,
    totalKobo: 420000,
    createdAt: new Date(baseTime + 9000),
  });

  const confirmedOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
    totalKobo: 430000,
    createdAt: new Date(baseTime + 10000),
  });

  const assignedWithOtpOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ASSIGNED,
    totalKobo: 440000,
    deliveryPartnerId: courierId,
    deliveryOtp: "654321",
    createdAt: new Date(baseTime + 11000),
  });

  const res = await api("GET", "/api/admin/dashboard", { token: adminToken });
  assert.equal(res.status, 200);
  const { stats, recentOrders } = res.data!;

  assert.equal(stats.totalOrders, baselineStats.totalOrders + 12);
  assert.equal(stats.totalUsers, baselineStats.totalUsers + 1);
  assert.equal(stats.totalProducts, baselineStats.totalProducts + 8);
  assert.equal(stats.outOfStockCount, baselineStats.outOfStockCount + 2);
  assert.equal(stats.lowStockCount, baselineStats.lowStockCount + 2);
  assert.equal(stats.paymentExceptionCount, baselineStats.paymentExceptionCount + 2);

  assert.equal(Array.isArray(recentOrders), true);
  assert.equal(recentOrders.length, 10, "recentOrders should be capped at 10");
  assert.equal(recentOrders[0].id, assignedWithOtpOrder.id, "newest order should be first");
  assert.equal(recentOrders[0].currency, "NGN");
  assert.equal(recentOrders[0].totalKobo, 440000);
  assert.equal(recentOrders[0].user?.email, customerEmail);
  assert.equal(recentOrders[0].deliveryPartner?.id, courierId);
  assert.equal(recentOrders[1].id, confirmedOrder.id);
  assert.equal(recentOrders[2].id, paidCancelledOrder.id);
  assert.equal(recentOrders[3].id, adminReviewOrder.id);

  // INV-3: deliveryOtp must never be present on any recentOrder
  for (const order of recentOrders) {
    assert.equal("deliveryOtp" in order, false, `deliveryOtp leaked on order ${order.id}`);
    assert.equal(order.deliveryOtp, undefined);
  }

  // Resolving ADMIN_REVIEW -> CONFIRMED drops the order out of ADMIN_REVIEW exceptions
  const beforeResolveExceptions = stats.paymentExceptionCount;
  const resolveRes = await api("PUT", `/api/orders/${adminReviewOrder.id}/status`, {
    token: adminToken,
    body: { fulfillmentStatus: "CONFIRMED", note: "Resolved in test" },
  });
  assert.equal(resolveRes.status, 200);

  const afterResolve = await api("GET", "/api/admin/dashboard", { token: adminToken });
  assert.equal(afterResolve.status, 200);
  assert.equal(
    afterResolve.data!.stats.paymentExceptionCount,
    beforeResolveExceptions - 1,
    "resolved CONFIRMED order must immediately decrement paymentExceptionCount",
  );
  const resolvedInRecent = afterResolve.data!.recentOrders.find(
    (o: any) => o.id === adminReviewOrder.id,
  );
  assert.equal(resolvedInRecent?.fulfillmentStatus, "CONFIRMED");
});

test("E05-REQ-03 & INV-3: GET /api/admin/orders filters by fulfillmentStatus and paymentStatus without exposing deliveryOtp", async () => {
  const confirmedOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
    totalKobo: 510000,
  });
  const assignedOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ASSIGNED,
    totalKobo: 520000,
    deliveryPartnerId: courierId,
    deliveryOtp: "987654",
  });
  const pendingOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PENDING,
    fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
    totalKobo: 530000,
  });

  // Unfiltered + pagination metadata
  const allRes = await api("GET", "/api/admin/orders", { token: adminToken });
  assert.equal(allRes.status, 200);
  assert.ok(Array.isArray(allRes.data!.orders));
  assert.equal(typeof allRes.data!.pagination?.total, "number");
  assert.equal(allRes.data!.pagination.limit, 50);
  assert.equal(allRes.data!.pagination.offset, 0);
  assert.equal(
    allRes.data!.pagination.hasMore,
    allRes.data!.orders.length < allRes.data!.pagination.total,
  );
  const allIds = new Set(allRes.data!.orders.map((o: any) => o.id));
  assert.ok(allIds.has(confirmedOrder.id));
  assert.ok(allIds.has(assignedOrder.id));
  assert.ok(allIds.has(pendingOrder.id));

  // Explicit limit/offset pagination returns non-overlapping slices
  const page1 = await api("GET", "/api/admin/orders?limit=1&offset=0", { token: adminToken });
  const page2 = await api("GET", "/api/admin/orders?limit=1&offset=1", { token: adminToken });
  assert.equal(page1.status, 200);
  assert.equal(page2.status, 200);
  assert.equal(page1.data!.orders.length, 1);
  assert.equal(page2.data!.orders.length, 1);
  assert.notEqual(page1.data!.orders[0].id, page2.data!.orders[0].id);
  assert.equal(page1.data!.pagination.limit, 1);
  assert.equal(page1.data!.pagination.offset, 0);
  assert.equal(page1.data!.pagination.hasMore, true);
  assert.equal(page2.data!.pagination.offset, 1);

  for (const order of allRes.data!.orders) {
    assert.equal("deliveryOtp" in order, false, `deliveryOtp leaked on order ${order.id}`);
    assert.equal(order.deliveryOtp, undefined);
  }

  // Filter by fulfillmentStatus=CONFIRMED
  const confirmedRes = await api("GET", "/api/admin/orders?fulfillmentStatus=CONFIRMED", {
    token: adminToken,
  });
  assert.equal(confirmedRes.status, 200);
  assert.ok(confirmedRes.data!.orders.some((o: any) => o.id === confirmedOrder.id));
  assert.equal(
    confirmedRes.data!.orders.some((o: any) => o.id === pendingOrder.id),
    false,
  );
  for (const order of confirmedRes.data!.orders) {
    assert.equal(order.fulfillmentStatus, "CONFIRMED");
    assert.equal("deliveryOtp" in order, false);
  }

  // Filter by paymentStatus=PAID
  const paidRes = await api("GET", "/api/admin/orders?paymentStatus=PAID", {
    token: adminToken,
  });
  assert.equal(paidRes.status, 200);
  assert.ok(paidRes.data!.orders.some((o: any) => o.id === confirmedOrder.id));
  assert.ok(paidRes.data!.orders.some((o: any) => o.id === assignedOrder.id));
  assert.equal(
    paidRes.data!.orders.some((o: any) => o.id === pendingOrder.id),
    false,
  );
  for (const order of paidRes.data!.orders) {
    assert.equal(order.paymentStatus, "PAID");
    assert.equal("deliveryOtp" in order, false);
  }

  // Filter by both fulfillmentStatus=ASSIGNED & paymentStatus=PAID
  const combinedRes = await api(
    "GET",
    "/api/admin/orders?fulfillmentStatus=ASSIGNED&paymentStatus=PAID",
    { token: adminToken },
  );
  assert.equal(combinedRes.status, 200);
  const matchingAssigned = combinedRes.data!.orders.find(
    (o: any) => o.id === assignedOrder.id,
  );
  assert.ok(matchingAssigned, "expected assigned order with deliveryPartner details");
  assert.equal(matchingAssigned.user?.email, customerEmail);
  assert.equal(matchingAssigned.deliveryPartner?.id, courierId);
  assert.equal("deliveryOtp" in matchingAssigned, false);

  for (const order of combinedRes.data!.orders) {
    assert.equal(order.fulfillmentStatus, "ASSIGNED");
    assert.equal(order.paymentStatus, "PAID");
  }

  // Filter combination with no matching rows returns empty array
  const emptyRes = await api(
    "GET",
    "/api/admin/orders?fulfillmentStatus=DELIVERED&paymentStatus=EXPIRED",
    { token: adminToken },
  );
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.data!.orders, []);
});

test("E05-REQ-04: GET /api/admin/orders rejects invalid or duplicate filter values with HTTP 400", async () => {
  const invalidFulfillment = await api(
    "GET",
    "/api/admin/orders?fulfillmentStatus=INVALID",
    { token: adminToken },
  );
  assert.equal(invalidFulfillment.status, 400);
  assert.equal(typeof invalidFulfillment.data?.message, "string");
  assert.ok(invalidFulfillment.data?.fieldErrors?.fulfillmentStatus);

  const invalidPayment = await api("GET", "/api/admin/orders?paymentStatus=UNKNOWN", {
    token: adminToken,
  });
  assert.equal(invalidPayment.status, 400);
  assert.equal(typeof invalidPayment.data?.message, "string");
  assert.ok(invalidPayment.data?.fieldErrors?.paymentStatus);

  const duplicateFulfillment = await api(
    "GET",
    "/api/admin/orders?fulfillmentStatus=CONFIRMED&fulfillmentStatus=ASSIGNED",
    { token: adminToken },
  );
  assert.equal(duplicateFulfillment.status, 400);
  assert.equal(typeof duplicateFulfillment.data?.message, "string");
  assert.ok(duplicateFulfillment.data?.fieldErrors?.fulfillmentStatus);

  // Unknown query param (e.g., misspelled filter) must be rejected with HTTP 400
  const unknownParam = await api(
    "GET",
    "/api/admin/orders?fulfilmentStatus=CONFIRMED",
    { token: adminToken },
  );
  assert.equal(unknownParam.status, 400);
  assert.equal(typeof unknownParam.data?.message, "string");

  // Invalid pagination query params must be rejected with HTTP 400 (including INT4 overflow)
  for (const query of [
    "limit=0",
    "limit=101",
    "limit=abc",
    "offset=-1",
    "offset=",
    "offset=2147483648",
  ]) {
    const invalidPage = await api("GET", `/api/admin/orders?${query}`, { token: adminToken });
    assert.equal(invalidPage.status, 400, `Expected 400 for query ${query}`);
  }

  // Offset beyond total returns empty page with hasMore=false
  const pastEnd = await api("GET", "/api/admin/orders?limit=10&offset=999999", {
    token: adminToken,
  });
  assert.equal(pastEnd.status, 200);
  assert.deepEqual(pastEnd.data!.orders, []);
  assert.equal(pastEnd.data!.pagination.hasMore, false);

  const duplicatePayment = await api(
    "GET",
    "/api/admin/orders?paymentStatus=PAID&paymentStatus=PENDING",
    { token: adminToken },
  );
  assert.equal(duplicatePayment.status, 400);
  assert.equal(typeof duplicatePayment.data?.message, "string");
  assert.ok(duplicatePayment.data?.fieldErrors?.paymentStatus);
});

test("INV-1: /api/admin/stock-warnings and /api/admin/payment-exceptions enforce 401/403 access control", async () => {
  for (const path of ["/api/admin/stock-warnings", "/api/admin/payment-exceptions"]) {
    const noToken = await api("GET", path);
    assert.equal(noToken.status, 401, `${path} without token should return 401`);
    assert.equal(typeof noToken.data?.message, "string");

    const badToken = await api("GET", path, { token: "not-a-valid-jwt" });
    assert.equal(badToken.status, 401, `${path} with invalid token should return 401`);
    assert.equal(typeof badToken.data?.message, "string");

    const custRes = await api("GET", path, { token: customerToken });
    assert.equal(custRes.status, 403, `${path} as customer should return 403`);
    assert.equal(typeof custRes.data?.message, "string");

    const courierRes = await api("GET", path, { token: courierToken });
    assert.equal(courierRes.status, 403, `${path} as courier should return 403`);
    assert.equal(typeof courierRes.data?.message, "string");
  }
});

test("E05-REQ-06, E05-REQ-07, INV-2: GET /api/admin/stock-warnings classifies active PREPACKED/BULK products and excludes inactive/healthy ones", async () => {
  const activeOosPrepacked = await seedProduct({
    name: `SW Active OOS Prepacked ${runId}`,
    isActive: true,
    basePortionSize: 1,
    onHand: 2,
    reserved: 2,
    inventoryMode: InventoryMode.PREPACKED,
  });
  const activeOosBulkPartial = await seedProduct({
    name: `SW Active OOS Bulk Partial ${runId}`,
    isActive: true,
    basePortionSize: 500,
    onHand: 400,
    reserved: 0,
    inventoryMode: InventoryMode.BULK,
  });
  const activeLowBulk5 = await seedProduct({
    name: `SW Active Low Bulk 5 ${runId}`,
    isActive: true,
    basePortionSize: 500,
    onHand: 2500,
    reserved: 0,
    inventoryMode: InventoryMode.BULK,
  });
  const activeLowBulk2 = await seedProduct({
    name: `SW Active Low Bulk 2 ${runId}`,
    isActive: true,
    basePortionSize: 500,
    onHand: 1200,
    reserved: 200,
    inventoryMode: InventoryMode.BULK,
  });
  const activeHealthyPrepacked6 = await seedProduct({
    name: `SW Active Healthy 6 ${runId}`,
    isActive: true,
    basePortionSize: 1,
    onHand: 6,
    reserved: 0,
    inventoryMode: InventoryMode.PREPACKED,
  });
  const inactiveOos = await seedProduct({
    name: `SW Inactive OOS ${runId}`,
    isActive: false,
    basePortionSize: 1,
    onHand: 0,
    reserved: 0,
    inventoryMode: InventoryMode.PREPACKED,
  });
  const inactiveLow = await seedProduct({
    name: `SW Inactive Low ${runId}`,
    isActive: false,
    basePortionSize: 1,
    onHand: 2,
    reserved: 0,
    inventoryMode: InventoryMode.PREPACKED,
  });

  const [warningsRes, dashboardRes] = await Promise.all([
    api("GET", "/api/admin/stock-warnings", { token: adminToken }),
    api("GET", "/api/admin/dashboard", { token: adminToken }),
  ]);

  assert.equal(warningsRes.status, 200);
  assert.equal(dashboardRes.status, 200);

  const { outOfStock, lowStock, outOfStockCount, lowStockCount } = warningsRes.data!;
  assert.equal(outOfStockCount, outOfStock.length);
  assert.equal(lowStockCount, lowStock.length);
  assert.equal(outOfStockCount, dashboardRes.data!.stats.outOfStockCount);
  assert.equal(lowStockCount, dashboardRes.data!.stats.lowStockCount);

  const foundOos = outOfStock.find((p: any) => p.id === activeOosPrepacked.id);
  assert.ok(foundOos, "active 0-portion PREPACKED product should be in outOfStock");
  assert.equal(foundOos.availablePortions, 0);
  assert.equal(foundOos.availableUnits, 0);
  assert.equal(foundOos.warningLevel, "OUT_OF_STOCK");

  const foundBulkPartialOos = outOfStock.find((p: any) => p.id === activeOosBulkPartial.id);
  assert.ok(
    foundBulkPartialOos,
    "active BULK product with 0 < availableUnits < basePortionSize should be in outOfStock",
  );
  assert.equal(foundBulkPartialOos.availablePortions, 0);
  assert.equal(foundBulkPartialOos.availableUnits, 400);
  assert.equal(foundBulkPartialOos.warningLevel, "OUT_OF_STOCK");

  const foundLow2Idx = lowStock.findIndex((p: any) => p.id === activeLowBulk2.id);
  const foundLow5Idx = lowStock.findIndex((p: any) => p.id === activeLowBulk5.id);
  assert.ok(foundLow2Idx >= 0, "active 2-portion BULK product should be in lowStock");
  assert.ok(foundLow5Idx >= 0, "active 5-portion BULK product should be in lowStock");
  assert.ok(
    foundLow2Idx < foundLow5Idx,
    "lowStock should be sorted by availablePortions ascending",
  );
  assert.equal(lowStock[foundLow5Idx].availablePortions, 5);
  assert.equal(lowStock[foundLow5Idx].availableUnits, 2500);
  assert.equal(lowStock[foundLow5Idx].warningLevel, "LOW_STOCK");

  const allWarningIds = new Set([
    ...outOfStock.map((p: any) => p.id),
    ...lowStock.map((p: any) => p.id),
  ]);
  assert.equal(
    allWarningIds.has(activeHealthyPrepacked6.id),
    false,
    "6-portion active product must be omitted",
  );
  assert.equal(
    allWarningIds.has(inactiveOos.id),
    false,
    "inactive OOS product must be omitted",
  );
  assert.equal(
    allWarningIds.has(inactiveLow.id),
    false,
    "inactive low-stock product must be omitted",
  );
});

test("E05-REQ-08, E05-REQ-09, INV-2, INV-3: GET /api/admin/payment-exceptions returns exception reasons, all payment attempts, omits deliveryOtp and resolved/confirmed orders", async () => {
  const baseTime = Date.now() + 900_000;

  const duplicateAttemptOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
    adminReviewReason: "DUPLICATE_PAYMENT_ATTEMPT",
    deliveryOtp: "112233",
    totalKobo: 360000,
    createdAt: new Date(baseTime + 1000),
    paymentAttempts: [
      {
        reference: `PAY-DUP-1-${runId}`,
        amountKobo: 360000,
        status: PaymentAttemptStatus.FAILED,
        provider: "PAYSTACK",
        providerStatus: "failed",
        failureReason: "Insufficient funds",
        createdAt: new Date(baseTime + 1100),
      },
      {
        reference: `PAY-DUP-2-${runId}`,
        amountKobo: 360000,
        status: PaymentAttemptStatus.SUCCEEDED,
        provider: "PAYSTACK",
        providerStatus: "success",
        verifiedAt: new Date(baseTime + 1200),
        createdAt: new Date(baseTime + 1200),
      },
    ],
  });

  const nullReasonReviewOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
    adminReviewReason: "   ",
    deliveryOtp: "223344",
    totalKobo: 410000,
    createdAt: new Date(baseTime + 1500),
  });

  const lateStockOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
    adminReviewReason: "LATE_PAYMENT_INSUFFICIENT_STOCK",
    deliveryOtp: "445566",
    totalKobo: 480000,
    createdAt: new Date(baseTime + 2000),
    paymentAttempts: [
      {
        reference: `PAY-LATE-${runId}`,
        amountKobo: 480000,
        status: PaymentAttemptStatus.SUCCEEDED,
        provider: "PAYSTACK",
        providerStatus: "success",
        verifiedAt: new Date(baseTime + 2100),
        createdAt: new Date(baseTime + 2100),
      },
    ],
  });

  const paidCancelledOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CANCELLED,
    adminReviewReason: null,
    deliveryOtp: "778899",
    totalKobo: 590000,
    createdAt: new Date(baseTime + 3000),
    paymentAttempts: [
      {
        reference: `PAY-CANC-${runId}`,
        amountKobo: 590000,
        status: PaymentAttemptStatus.SUCCEEDED,
        provider: "PAYSTACK",
        providerStatus: "success",
        verifiedAt: new Date(baseTime + 3100),
        createdAt: new Date(baseTime + 3100),
      },
    ],
  });

  const confirmedNormalOrder = await seedOrder({
    userId: customerId,
    paymentStatus: PaymentStatus.PAID,
    fulfillmentStatus: FulfillmentStatus.CONFIRMED,
    deliveryOtp: "990011",
    totalKobo: 610000,
    createdAt: new Date(baseTime + 4000),
  });

  const [beforeExRes, beforeDashRes] = await Promise.all([
    api("GET", "/api/admin/payment-exceptions", { token: adminToken }),
    api("GET", "/api/admin/dashboard", { token: adminToken }),
  ]);

  assert.equal(beforeExRes.status, 200);
  assert.equal(beforeDashRes.status, 200);
  const orders = beforeExRes.data!.orders as any[];
  assert.equal(orders.length, beforeDashRes.data!.stats.paymentExceptionCount);

  // Newest-first ordering among our 3 seeded exceptions
  const cancelledIdx = orders.findIndex((o) => o.id === paidCancelledOrder.id);
  const lateIdx = orders.findIndex((o) => o.id === lateStockOrder.id);
  const dupIdx = orders.findIndex((o) => o.id === duplicateAttemptOrder.id);
  assert.ok(cancelledIdx >= 0 && lateIdx >= 0 && dupIdx >= 0);
  assert.ok(cancelledIdx < lateIdx && lateIdx < dupIdx, "exceptions must be ordered newest first");

  // Normal PAID CONFIRMED order must be omitted
  assert.equal(
    orders.some((o) => o.id === confirmedNormalOrder.id),
    false,
    "PAID CONFIRMED order must not appear in payment exceptions",
  );

  // Check derived category & reason for PAID + CANCELLED
  const cancelledRow = orders[cancelledIdx];
  assert.equal(cancelledRow.exceptionCategory, "PAID_AFTER_CANCELLATION_REFUND_REVIEW");
  assert.equal(cancelledRow.exceptionReason, "PAID_AFTER_CANCELLATION_REFUND_REVIEW");
  assert.equal(cancelledRow.user?.email, customerEmail);
  assert.equal(cancelledRow.paymentAttempts.length, 1);
  assert.equal(cancelledRow.paymentAttempts[0].reference, `PAY-CANC-${runId}`);

  // Check ADMIN_REVIEW orders & all paymentAttempts
  const dupRow = orders[dupIdx];
  assert.equal(dupRow.exceptionCategory, "DUPLICATE_PAYMENT_ATTEMPT");
  assert.equal(dupRow.exceptionReason, "DUPLICATE_PAYMENT_ATTEMPT");
  assert.equal(dupRow.paymentAttempts.length, 2);
  assert.equal(dupRow.paymentAttempts[0].reference, `PAY-DUP-2-${runId}`);
  assert.equal(dupRow.paymentAttempts[0].provider, "PAYSTACK");
  assert.equal(dupRow.paymentAttempts[0].providerStatus, "success");
  assert.equal(dupRow.paymentAttempts[1].reference, `PAY-DUP-1-${runId}`);
  assert.equal(dupRow.paymentAttempts[1].failureReason, "Insufficient funds");

  const lateRow = orders[lateIdx];
  assert.equal(lateRow.exceptionCategory, "LATE_PAYMENT_INSUFFICIENT_STOCK");
  assert.equal(lateRow.exceptionReason, "LATE_PAYMENT_INSUFFICIENT_STOCK");

  const nullReasonRow = orders.find((o) => o.id === nullReasonReviewOrder.id);
  assert.ok(nullReasonRow, "ADMIN_REVIEW order with whitespace reason must appear");
  assert.equal(nullReasonRow.exceptionCategory, "ADMIN_REVIEW_REQUIRED");
  assert.equal(nullReasonRow.exceptionReason, "ADMIN_REVIEW_REQUIRED");

  // Optional bounded limit query parameter caps returned rows and rejects invalid values
  const limitedRes = await api("GET", "/api/admin/payment-exceptions?limit=2", {
    token: adminToken,
  });
  assert.equal(limitedRes.status, 200);
  assert.equal(limitedRes.data!.orders.length, 2);

  for (const query of ["limit=0", "limit=101", "limit=abc", "unknown=1"]) {
    const invalidExRes = await api("GET", `/api/admin/payment-exceptions?${query}`, {
      token: adminToken,
    });
    assert.equal(invalidExRes.status, 400, `Expected 400 for payment-exceptions?${query}`);
  }

  // INV-3: No deliveryOtp leaked on any payment exception order
  for (const order of orders) {
    assert.equal("deliveryOtp" in order, false, `deliveryOtp leaked on exception order ${order.id}`);
    assert.equal(order.deliveryOtp, undefined);
  }

  // E05-REQ-09: Transitioning ADMIN_REVIEW -> CONFIRMED removes it from exceptions and decrements dashboard count
  const beforeCount = beforeDashRes.data!.stats.paymentExceptionCount;
  const confirmRes = await api("PUT", `/api/orders/${lateStockOrder.id}/status`, {
    token: adminToken,
    body: { fulfillmentStatus: "CONFIRMED", note: "Stock verified and confirmed" },
  });
  assert.equal(confirmRes.status, 200);

  const [afterExRes, afterDashRes] = await Promise.all([
    api("GET", "/api/admin/payment-exceptions", { token: adminToken }),
    api("GET", "/api/admin/dashboard", { token: adminToken }),
  ]);
  assert.equal(afterExRes.status, 200);
  assert.equal(afterDashRes.status, 200);
  assert.equal(
    afterExRes.data!.orders.some((o: any) => o.id === lateStockOrder.id),
    false,
    "resolved ADMIN_REVIEW order must be omitted from payment exceptions",
  );
  assert.equal(
    afterDashRes.data!.stats.paymentExceptionCount,
    beforeCount - 1,
    "dashboard paymentExceptionCount must decrement by 1",
  );
});
