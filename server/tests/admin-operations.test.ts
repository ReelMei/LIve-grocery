import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import bcrypt from "bcrypt";
import {
  FulfillmentStatus,
  InventoryMode,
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
  createdAt?: Date;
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
  const userIds = [adminUserId, customerId].filter(Boolean);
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

  assert.equal(stats.totalOrders, baselineStats.totalOrders + 11);
  assert.equal(stats.totalUsers, baselineStats.totalUsers);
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

  // Unfiltered
  const allRes = await api("GET", "/api/admin/orders", { token: adminToken });
  assert.equal(allRes.status, 200);
  assert.ok(Array.isArray(allRes.data!.orders));
  const allIds = new Set(allRes.data!.orders.map((o: any) => o.id));
  assert.ok(allIds.has(confirmedOrder.id));
  assert.ok(allIds.has(assignedOrder.id));
  assert.ok(allIds.has(pendingOrder.id));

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

  const duplicatePayment = await api(
    "GET",
    "/api/admin/orders?paymentStatus=PAID&paymentStatus=PENDING",
    { token: adminToken },
  );
  assert.equal(duplicatePayment.status, 400);
  assert.equal(typeof duplicatePayment.data?.message, "string");
  assert.ok(duplicatePayment.data?.fieldErrors?.paymentStatus);
});
