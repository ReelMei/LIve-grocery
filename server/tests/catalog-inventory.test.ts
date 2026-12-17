import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { after, before, test } from "node:test"
import bcrypt from "bcrypt"

const databaseUrl = process.env.TEST_DATABASE_URL
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database")
process.env.DATABASE_URL = databaseUrl
const secret = randomUUID()
process.env.JWT_SECRET = secret
const runId = randomUUID()
const email = (name: string) => `${name}-${runId}@example.com`
const adminEmail = email("catalog-admin")
const customerEmail = email("catalog-shopper")
process.env.ADMIN_EMAILS = adminEmail

const { app } = await import("../server.js")
const { prisma } = await import("../config/prisma.js")
const server = app.listen(0, "127.0.0.1")
let baseUrl: string
const password = "catalog-test-password"
let adminToken: string
let adminUserId: string
let customerToken: string
const createdProductIds: string[] = []

async function request(path: string, method = "GET", body?: unknown, token?: string) {
    const response = await fetch(baseUrl + path, {
        method,
        headers: {
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, body: response.status === 204 ? null : await response.json() }
}

before(async () => {
    await once(server, "listening")
    const bound = server.address()
    assert.ok(bound && typeof bound === "object")
    baseUrl = `http://127.0.0.1:${bound.port}/api`

    const adminUser = await prisma.user.create({
        data: {
            name: "Catalog Admin",
            email: adminEmail,
            password: await bcrypt.hash(password, 10),
        },
    })
    adminUserId = adminUser.id

    const adminLogin = await request("/auth/login", "POST", { email: adminEmail, password })
    assert.equal(adminLogin.status, 200)
    adminToken = adminLogin.body.token

    const registered = await request("/auth/register", "POST", {
        name: "Catalog Shopper",
        email: customerEmail,
        password,
    })
    assert.equal(registered.status, 201)
    customerToken = registered.body.token
})

after(async () => {
    try {
        if (createdProductIds.length > 0) {
            await prisma.product.deleteMany({ where: { id: { in: createdProductIds } } })
        }
        await prisma.user.deleteMany({ where: { email: { contains: `-${runId}@example.com` } } })
    } finally {
        await Promise.all([
            prisma.$disconnect(),
            new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
        ])
    }
})

test("E02-REQ-01: admin creates bulk and prepacked products with persisted InventoryBalance", async () => {
    const bulkSku = `BULK-RICE-${runId.slice(0, 8)}`
    const bulkRes = await request(
        "/products",
        "POST",
        {
            name: `Ofada Rice ${runId.slice(0, 6)}`,
            description: "Local unpolished rice",
            sku: bulkSku,
            category: "grains-rice",
            image: "https://example.com/rice.jpg",
            inventoryMode: "BULK",
            basePortionSize: 500,
            portionUnit: "g",
            priceKobo: 80000,
            initialStock: 0,
        },
        adminToken,
    )
    assert.equal(bulkRes.status, 201)
    const bulkProduct = bulkRes.body.product
    createdProductIds.push(bulkProduct.id)
    assert.equal(bulkProduct.inventoryMode, "BULK")
    assert.equal(bulkProduct.basePortionSize, 500)
    assert.equal(bulkProduct.portionUnit, "g")
    assert.equal(bulkProduct.priceKobo, 80000)
    assert.equal(bulkProduct.price, 800)
    assert.equal(bulkProduct.unit, "500 g")
    assert.equal(bulkProduct.stock, 0)
    assert.deepEqual(bulkProduct.inventory, {
        onHand: 0,
        reserved: 0,
        available: 0,
        mode: "BULK",
        unit: "g",
    })

    const bulkBalance = await prisma.inventoryBalance.findUnique({ where: { productId: bulkProduct.id } })
    assert.ok(bulkBalance)
    assert.equal(bulkBalance.onHand, 0)
    assert.equal(bulkBalance.reserved, 0)

    const prepackedSku = `PACK-RICE-${runId.slice(0, 8)}`
    const prepackedRes = await request(
        "/products",
        "POST",
        {
            name: `Packaged Rice ${runId.slice(0, 6)}`,
            description: "Sealed 500 g pack",
            sku: prepackedSku,
            category: "grains-rice",
            image: "https://example.com/pack.jpg",
            inventoryMode: "PREPACKED",
            basePortionSize: 500,
            portionUnit: "g",
            priceKobo: 80000,
            initialStock: 10,
        },
        adminToken,
    )
    assert.equal(prepackedRes.status, 201)
    const prepackedProduct = prepackedRes.body.product
    createdProductIds.push(prepackedProduct.id)
    assert.equal(prepackedProduct.inventoryMode, "PREPACKED")
    assert.equal(prepackedProduct.stock, 10)
    assert.deepEqual(prepackedProduct.inventory, {
        onHand: 10,
        reserved: 0,
        available: 10,
        mode: "PREPACKED",
        unit: "pack",
    })

    // Duplicate SKU rejected with 409
    const dupRes = await request(
        "/products",
        "POST",
        {
            name: "Duplicate SKU Product",
            sku: bulkSku,
            category: "grains-rice",
            inventoryMode: "PREPACKED",
            basePortionSize: 1,
            portionUnit: "pack",
            priceKobo: 50000,
            initialStock: 2,
        },
        adminToken,
    )
    assert.equal(dupRes.status, 409)
    assert.ok(dupRes.body.fieldErrors.sku.length)

    // GET /api/products/:id includes inventory summary
    const fetched = await request(`/products/${prepackedProduct.id}`)
    assert.equal(fetched.status, 200)
    assert.deepEqual(fetched.body.product.inventory, prepackedProduct.inventory)

    // GET /api/products includes inventory summary
    const list = await request(`/products?search=${encodeURIComponent(runId.slice(0, 6))}`)
    assert.equal(list.status, 200)
    const found = list.body.products.find((p: { id: string }) => p.id === bulkProduct.id)
    assert.ok(found)
    assert.deepEqual(found.inventory, bulkProduct.inventory)
})

test("E02-REQ-02: admin SET and DELTA stock adjustments update balance and record StockAdjustment history", async () => {
    const createRes = await request(
        "/products",
        "POST",
        {
            name: `Stockable Rice ${runId.slice(0, 6)}`,
            category: "grains-rice",
            inventoryMode: "BULK",
            basePortionSize: 500,
            portionUnit: "g",
            priceKobo: 80000,
            initialStock: 0,
        },
        adminToken,
    )
    assert.equal(createRes.status, 201)
    const productId = createRes.body.product.id
    createdProductIds.push(productId)

    const setRes = await request(
        `/products/${productId}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: 5000, reason: "Initial morning delivery" },
        adminToken,
    )
    assert.equal(setRes.status, 200)
    assert.equal(setRes.body.product.stock, 5000)
    assert.equal(setRes.body.product.inventory.onHand, 5000)
    assert.equal(setRes.body.product.inventory.available, 5000)
    assert.equal(setRes.body.adjustment.mode, "SET")
    assert.equal(setRes.body.adjustment.previousOnHand, 0)
    assert.equal(setRes.body.adjustment.newOnHand, 5000)
    assert.equal(setRes.body.adjustment.delta, 5000)
    assert.equal(setRes.body.adjustment.adminUserId, adminUserId)

    const deltaRes = await request(
        `/products/${productId}/stock-adjustments`,
        "POST",
        { mode: "DELTA", delta: 1500, reason: "Afternoon restock" },
        adminToken,
    )
    assert.equal(deltaRes.status, 200)
    assert.equal(deltaRes.body.product.stock, 6500)
    assert.equal(deltaRes.body.product.inventory.onHand, 6500)
    assert.equal(deltaRes.body.adjustment.mode, "DELTA")
    assert.equal(deltaRes.body.adjustment.previousOnHand, 5000)
    assert.equal(deltaRes.body.adjustment.newOnHand, 6500)
    assert.equal(deltaRes.body.adjustment.delta, 1500)
    assert.equal(deltaRes.body.adjustment.adminUserId, adminUserId)

    const history = await prisma.stockAdjustment.findMany({
        where: { productId },
        orderBy: { createdAt: "asc" },
    })
    assert.equal(history.length, 2)
    assert.equal(history[0].newOnHand, 5000)
    assert.equal(history[1].newOnHand, 6500)

    const missingRes = await request(
        `/products/${randomUUID()}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: 10, reason: "Missing product" },
        adminToken,
    )
    assert.equal(missingRes.status, 404)
})

test("E02-REQ-03 & INV-1/INV-2: rejects non-positive price/portion, invalid bulk unit, and negative/below-reserved stock", async () => {
    const basePayload = {
        name: `Invalid Product ${runId.slice(0, 6)}`,
        category: "grains-rice",
        inventoryMode: "BULK",
        basePortionSize: 500,
        portionUnit: "g",
        priceKobo: 80000,
        initialStock: 0,
    }

    for (const [override, expectedField] of [
        [{ priceKobo: 0 }, "priceKobo"],
        [{ priceKobo: -100 }, "priceKobo"],
        [{ basePortionSize: 0 }, "basePortionSize"],
        [{ basePortionSize: -10 }, "basePortionSize"],
        [{ portionUnit: "kg" }, "portionUnit"],
        [{ portionUnit: "piece" }, "portionUnit"],
        [{ initialStock: -1 }, "initialStock"],
    ] as const) {
        const res = await request("/products", "POST", { ...basePayload, ...override }, adminToken)
        assert.equal(res.status, 400)
        assert.ok(res.body.fieldErrors[expectedField]?.length, `expected fieldError for ${expectedField}`)
    }

    const leakedCount = await prisma.product.count({ where: { name: basePayload.name } })
    assert.equal(leakedCount, 0)

    // Create a valid product and set reserved > 0 to verify INV-2
    const created = await request("/products", "POST", { ...basePayload, name: `Reserved Rice ${runId.slice(0, 6)}`, initialStock: 2000 }, adminToken)
    assert.equal(created.status, 201)
    const productId = created.body.product.id
    createdProductIds.push(productId)

    await prisma.inventoryBalance.update({
        where: { productId },
        data: { reserved: 1000 },
    })

    const belowReservedSet = await request(
        `/products/${productId}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: 500, reason: "Too low" },
        adminToken,
    )
    assert.equal(belowReservedSet.status, 400)

    const negativeSet = await request(
        `/products/${productId}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: -10, reason: "Negative" },
        adminToken,
    )
    assert.equal(negativeSet.status, 400)

    const belowReservedDelta = await request(
        `/products/${productId}/stock-adjustments`,
        "POST",
        { mode: "DELTA", delta: -1500, reason: "Below reserved" },
        adminToken,
    )
    assert.equal(belowReservedDelta.status, 400)

    // Balance unchanged and no adjustment rows created
    const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId } })
    assert.equal(balance.onHand, 2000)
    assert.equal(balance.reserved, 1000)
    assert.equal(await prisma.stockAdjustment.count({ where: { productId } }), 0)

    // Database CHECK constraints enforce INV-1 and INV-2 even if API validation is bypassed
    await assert.rejects(
        prisma.product.create({
            data: {
                name: "DB Constraint Check",
                price: 0,
                priceKobo: 0,
                image: "",
                category: "grains-rice",
                basePortionSize: 500,
                portionUnit: "g",
            },
        }),
        /Product_priceKobo_positive_check/,
    )
    await assert.rejects(
        prisma.inventoryBalance.update({
            where: { productId },
            data: { onHand: 500 },
        }),
        /InventoryBalance_onHand_reserved_check/,
    )
})

test("INV-3: unauthenticated and non-admin callers cannot create products or adjust stock", async () => {
    const seed = await request(
        "/products",
        "POST",
        {
            name: `Auth Check Rice ${runId.slice(0, 6)}`,
            category: "grains-rice",
            inventoryMode: "PREPACKED",
            basePortionSize: 500,
            portionUnit: "g",
            priceKobo: 80000,
            initialStock: 5,
        },
        adminToken,
    )
    assert.equal(seed.status, 201)
    const productId = seed.body.product.id
    createdProductIds.push(productId)

    const payload = {
        name: `Unauthorized Rice ${runId.slice(0, 6)}`,
        category: "grains-rice",
        inventoryMode: "BULK",
        basePortionSize: 500,
        portionUnit: "g",
        priceKobo: 80000,
        initialStock: 1000,
    }
    const adjustmentPayload = { mode: "SET", quantity: 999, reason: "Unauthorized attempt" }

    // Unauthenticated -> 401
    assert.equal((await request("/products", "POST", payload)).status, 401)
    assert.equal((await request("/products", "POST", payload, "invalid-token")).status, 401)
    assert.equal((await request(`/products/${productId}/stock-adjustments`, "POST", adjustmentPayload)).status, 401)
    assert.equal((await request(`/products/${productId}/stock-adjustments`, "POST", adjustmentPayload, "invalid-token")).status, 401)

    // Non-admin customer -> 403
    assert.equal((await request("/products", "POST", payload, customerToken)).status, 403)
    assert.equal((await request(`/products/${productId}/stock-adjustments`, "POST", adjustmentPayload, customerToken)).status, 403)

    // State unchanged
    assert.equal(await prisma.product.count({ where: { name: payload.name } }), 0)
    const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId } })
    assert.equal(balance.onHand, 5)
    assert.equal(await prisma.stockAdjustment.count({ where: { productId } }), 0)
})
