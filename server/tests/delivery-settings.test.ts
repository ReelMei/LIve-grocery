import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";
import bcrypt from "bcrypt";

const databaseUrl = process.env.TEST_DATABASE_URL;
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database");
process.env.DATABASE_URL = databaseUrl;

const jwtSecret = randomUUID();
const paystackSecret = `sk_test_${randomUUID().replace(/-/g, "")}`;
const runId = randomUUID().slice(0, 8);
const adminEmail = `delivery-admin-${runId}@example.com`;
const customerEmail = `delivery-customer-${runId}@example.com`;
const courierEmail = `delivery-courier-${runId}@example.com`;
const password = "delivery-settings-test-password";

process.env.JWT_SECRET = jwtSecret;
process.env.PAYSTACK_SECRET_KEY = paystackSecret;
process.env.CLIENT_URL = "http://127.0.0.1:15173";
process.env.ADMIN_EMAILS = adminEmail;
delete process.env.INNGEST_EVENT_KEY;

// Minimal local Paystack mock for checkout quoting tests
const paystackMock = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = req.url ?? "";
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");

  if (req.method === "POST" && url === "/transaction/initialize") {
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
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

const server = app.listen(0, "127.0.0.1");
let baseUrl: string;
let adminUserId: string;
let adminToken: string;
let customerUserId: string;
let customerToken: string;
let courierId: string;
let courierToken: string;
let productId: string;
const createdCategoryIds: string[] = [];

async function api(
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...options.headers,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, body: json };
}

before(async () => {
  await once(server, "listening");
  const bound = server.address();
  assert.ok(bound && typeof bound === "object");
  baseUrl = `http://127.0.0.1:${bound.port}/api`;

  const passwordHash = await bcrypt.hash(password, 10);

  const adminUser = await prisma.user.create({
    data: { name: "Delivery Admin", email: adminEmail, password: passwordHash },
  });
  adminUserId = adminUser.id;

  const adminLogin = await api("/auth/login", {
    method: "POST",
    body: { email: adminEmail, password },
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.body.token;

  const customerRegister = await api("/auth/register", {
    method: "POST",
    body: { name: "Delivery Customer", email: customerEmail, password },
  });
  assert.equal(customerRegister.status, 201);
  customerUserId = customerRegister.body.user.id;
  customerToken = customerRegister.body.token;

  const courierCreate = await api("/admin/couriers", {
    method: "POST",
    token: adminToken,
    body: {
      name: "Delivery Courier",
      email: courierEmail,
      password,
      phone: "+2348011112222",
      vehicleType: "bike",
    },
  });
  assert.equal(courierCreate.status, 201);
  courierId = courierCreate.body.courier.id;

  const courierLogin = await api("/auth/login", {
    method: "POST",
    body: { email: courierEmail, password, role: "courier" },
  });
  assert.equal(courierLogin.status, 200);
  courierToken = courierLogin.body.token;

  // Create category + product priced at ₦5,000 (500,000 kobo) per portion for clean threshold math
  const category = await prisma.category.create({
    data: {
      name: `Delivery Cat ${runId}`,
      slug: `delivery-cat-${runId}`,
      description: "Test category",
      image: "https://example.com/cat.png",
    },
  });
  createdCategoryIds.push(category.id);

  const product = await prisma.product.create({
    data: {
      name: `Delivery Rice ${runId}`,
      sku: `DEL-RICE-${runId}`,
      description: "Test product for delivery pricing",
      price: 5000,
      priceKobo: 500000,
      unit: "pack",
      portionUnit: "kg",
      basePortionSize: 2,
      inventoryMode: "PREPACKED",
      image: "https://example.com/rice.png",
      stock: 50,
      isActive: true,
      category: category.name,
      categoryId: category.id,
      inventoryBalance: {
        create: { onHand: 50, reserved: 0 },
      },
    },
  });
  productId = product.id;

  // Start from known default settings
  await prisma.deliverySettings.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      flatFeeKobo: 0,
      freeDeliveryThresholdKobo: null,
      updatedByUserId: null,
    },
    update: {
      flatFeeKobo: 0,
      freeDeliveryThresholdKobo: null,
      updatedByUserId: null,
    },
  });
});

after(async () => {
  try {
    await prisma.deliverySettings.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        flatFeeKobo: 0,
        freeDeliveryThresholdKobo: null,
        updatedByUserId: null,
      },
      update: {
        flatFeeKobo: 0,
        freeDeliveryThresholdKobo: null,
        updatedByUserId: null,
      },
    });
    if (customerUserId) {
      await prisma.order.deleteMany({ where: { userId: customerUserId } });
    }
    if (productId) {
      await prisma.product.deleteMany({ where: { id: productId } });
    }
    if (createdCategoryIds.length > 0) {
      await prisma.category.deleteMany({ where: { id: { in: createdCategoryIds } } });
    }
    if (courierId) {
      await prisma.deliveryPartner.deleteMany({ where: { id: courierId } });
    }
    await prisma.user.deleteMany({
      where: { id: { in: [adminUserId, customerUserId].filter(Boolean) } },
    });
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

test("E03-REQ-14: admin reads, updates, resets, and validates delivery settings", async () => {
  const initial = await api("/admin/delivery-settings", { token: adminToken });
  assert.equal(initial.status, 200);
  assert.equal(initial.body.settings.id, "default");
  assert.equal(initial.body.settings.flatFeeKobo, 0);
  assert.equal(initial.body.settings.freeDeliveryThresholdKobo, null);
  assert.equal(typeof initial.body.settings.updatedAt, "string");

  // Update fee and threshold
  const updated = await api("/admin/delivery-settings", {
    method: "PUT",
    token: adminToken,
    body: { flatFeeKobo: 150000, freeDeliveryThresholdKobo: 2000000 },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.settings.id, "default");
  assert.equal(updated.body.settings.flatFeeKobo, 150000);
  assert.equal(updated.body.settings.freeDeliveryThresholdKobo, 2000000);

  // Verify DB persisted singleton row with updatedByUserId
  const dbRow = await prisma.deliverySettings.findUnique({ where: { id: "default" } });
  assert.ok(dbRow);
  assert.equal(dbRow.flatFeeKobo, 150000);
  assert.equal(dbRow.freeDeliveryThresholdKobo, 2000000);
  assert.equal(dbRow.updatedByUserId, adminUserId);

  // Public GET /api/delivery-settings reflects updated values in { settings } shape
  const publicRes = await api("/delivery-settings");
  assert.equal(publicRes.status, 200);
  assert.deepEqual(Object.keys(publicRes.body), ["settings"]);
  assert.equal(publicRes.body.settings.flatFeeKobo, 150000);
  assert.equal(publicRes.body.settings.freeDeliveryThresholdKobo, 2000000);

  // Validation rejections: negative, non-integer, missing required fields, unknown fields
  const invalidPayloads = [
    { flatFeeKobo: -100, freeDeliveryThresholdKobo: null },
    { flatFeeKobo: 150000, freeDeliveryThresholdKobo: -1 },
    { flatFeeKobo: 1500.5, freeDeliveryThresholdKobo: null },
    { flatFeeKobo: 150000, freeDeliveryThresholdKobo: 20000.25 },
    { flatFeeKobo: "150000", freeDeliveryThresholdKobo: null },
    { flatFeeKobo: 150000 },
    { freeDeliveryThresholdKobo: null },
    { flatFeeKobo: 150000, freeDeliveryThresholdKobo: null, taxKobo: 500 },
  ];

  for (const payload of invalidPayloads) {
    const res = await api("/admin/delivery-settings", {
      method: "PUT",
      token: adminToken,
      body: payload,
    });
    assert.equal(res.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
    assert.equal(typeof res.body.message, "string");
    assert.ok(res.body.fieldErrors && typeof res.body.fieldErrors === "object");
  }

  // Reset to 0 fee and null threshold
  const reset = await api("/admin/delivery-settings", {
    method: "PUT",
    token: adminToken,
    body: { flatFeeKobo: 0, freeDeliveryThresholdKobo: null },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.settings.flatFeeKobo, 0);
  assert.equal(reset.body.settings.freeDeliveryThresholdKobo, null);
});

test("E03-REQ-15: unauthenticated, customer, and courier callers are denied without mutating settings", async () => {
  // Seed known settings
  const seedRes = await api("/admin/delivery-settings", {
    method: "PUT",
    token: adminToken,
    body: { flatFeeKobo: 120000, freeDeliveryThresholdKobo: 1500000 },
  });
  assert.equal(seedRes.status, 200);

  // Unauthenticated -> 401
  const unauthGet = await api("/admin/delivery-settings");
  assert.equal(unauthGet.status, 401);
  const unauthPut = await api("/admin/delivery-settings", {
    method: "PUT",
    body: { flatFeeKobo: 999900, freeDeliveryThresholdKobo: null },
  });
  assert.equal(unauthPut.status, 401);

  // Customer -> 403
  const customerGet = await api("/admin/delivery-settings", { token: customerToken });
  assert.equal(customerGet.status, 403);
  const customerPut = await api("/admin/delivery-settings", {
    method: "PUT",
    token: customerToken,
    body: { flatFeeKobo: 999900, freeDeliveryThresholdKobo: null },
  });
  assert.equal(customerPut.status, 403);

  // Courier -> 403
  const courierGet = await api("/admin/delivery-settings", { token: courierToken });
  assert.equal(courierGet.status, 403);
  const courierPut = await api("/admin/delivery-settings", {
    method: "PUT",
    token: courierToken,
    body: { flatFeeKobo: 999900, freeDeliveryThresholdKobo: null },
  });
  assert.equal(courierPut.status, 403);

  // Verify settings were NOT mutated
  const verifyRes = await api("/admin/delivery-settings", { token: adminToken });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.body.settings.flatFeeKobo, 120000);
  assert.equal(verifyRes.body.settings.freeDeliveryThresholdKobo, 1500000);
});

test("E03-REQ-16: checkout applies fee/threshold and preserves prior order quotes after updates", async () => {
  const inlineAddress = {
    label: "Lekki Home",
    address: "14 Admiralty Way",
    city: "Lagos",
    state: "Lagos",
    zip: "106104",
  };

  // Set fee ₦1,500 (150,000 kobo), threshold ₦20,000 (2,000,000 kobo)
  const set1 = await api("/admin/delivery-settings", {
    method: "PUT",
    token: adminToken,
    body: { flatFeeKobo: 150000, freeDeliveryThresholdKobo: 2000000 },
  });
  assert.equal(set1.status, 200);

  // Checkout 1: 3 portions * 500,000 = 1,500,000 kobo (below threshold) -> fee 150,000
  const checkoutBelow = await api("/checkout", {
    method: "POST",
    token: customerToken,
    headers: { "Idempotency-Key": randomUUID() },
    body: {
      address: inlineAddress,
      saveAddress: false,
      items: [{ productId, portions: 3 }],
    },
  });
  assert.equal(checkoutBelow.status, 201);
  assert.equal(checkoutBelow.body.order.subtotalKobo, 1500000);
  assert.equal(checkoutBelow.body.order.deliveryFeeKobo, 150000);
  assert.equal(checkoutBelow.body.order.taxKobo, 0);
  assert.equal(checkoutBelow.body.order.totalKobo, 1650000);
  const orderBelowId = checkoutBelow.body.order.id;

  // Checkout 2: 4 portions * 500,000 = 2,000,000 kobo (at threshold) -> fee 0
  const checkoutAtThreshold = await api("/checkout", {
    method: "POST",
    token: customerToken,
    headers: { "Idempotency-Key": randomUUID() },
    body: {
      address: inlineAddress,
      saveAddress: false,
      items: [{ productId, portions: 4 }],
    },
  });
  assert.equal(checkoutAtThreshold.status, 201);
  assert.equal(checkoutAtThreshold.body.order.subtotalKobo, 2000000);
  assert.equal(checkoutAtThreshold.body.order.deliveryFeeKobo, 0);
  assert.equal(checkoutAtThreshold.body.order.taxKobo, 0);
  assert.equal(checkoutAtThreshold.body.order.totalKobo, 2000000);
  const orderAtThresholdId = checkoutAtThreshold.body.order.id;

  // Admin updates fee to ₦2,500 (250,000 kobo) and removes threshold (null)
  const set2 = await api("/admin/delivery-settings", {
    method: "PUT",
    token: adminToken,
    body: { flatFeeKobo: 250000, freeDeliveryThresholdKobo: null },
  });
  assert.equal(set2.status, 200);

  // Prior orders MUST retain their originally quoted deliveryFeeKobo and totalKobo
  const reloadedBelow = await api(`/orders/${orderBelowId}`, { token: customerToken });
  assert.equal(reloadedBelow.status, 200);
  assert.equal(reloadedBelow.body.order.deliveryFeeKobo, 150000);
  assert.equal(reloadedBelow.body.order.totalKobo, 1650000);

  const reloadedAtThreshold = await api(`/orders/${orderAtThresholdId}`, {
    token: customerToken,
  });
  assert.equal(reloadedAtThreshold.status, 200);
  assert.equal(reloadedAtThreshold.body.order.deliveryFeeKobo, 0);
  assert.equal(reloadedAtThreshold.body.order.totalKobo, 2000000);

  // Checkout 3: threshold is null, so 5 portions (2,500,000 kobo) still pays flatFeeKobo 250,000
  const checkoutNoThreshold = await api("/checkout", {
    method: "POST",
    token: customerToken,
    headers: { "Idempotency-Key": randomUUID() },
    body: {
      address: inlineAddress,
      saveAddress: false,
      items: [{ productId, portions: 5 }],
    },
  });
  assert.equal(checkoutNoThreshold.status, 201);
  assert.equal(checkoutNoThreshold.body.order.deliveryFeeKobo, 250000);
  assert.equal(checkoutNoThreshold.body.order.totalKobo, 2750000);

  // Admin sets flatFeeKobo to 0 -> new checkout charges 0
  const setZero = await api("/admin/delivery-settings", {
    method: "PUT",
    token: adminToken,
    body: { flatFeeKobo: 0, freeDeliveryThresholdKobo: null },
  });
  assert.equal(setZero.status, 200);

  const checkoutZero = await api("/checkout", {
    method: "POST",
    token: customerToken,
    headers: { "Idempotency-Key": randomUUID() },
    body: {
      address: inlineAddress,
      saveAddress: false,
      items: [{ productId, portions: 1 }],
    },
  });
  assert.equal(checkoutZero.status, 201);
  assert.equal(checkoutZero.body.order.subtotalKobo, 500000);
  assert.equal(checkoutZero.body.order.deliveryFeeKobo, 0);
  assert.equal(checkoutZero.body.order.totalKobo, 500000);
});
