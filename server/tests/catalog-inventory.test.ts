import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs/promises"
import path from "node:path"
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
// Ensure upload tests exercise local disk fallback deterministically without external Cloudinary calls
delete process.env.CLOUDINARY_CLOUD_NAME
delete process.env.CLOUDINARY_API_KEY
delete process.env.CLOUDINARY_API_SECRET

const { app } = await import("../server.js")
const { prisma } = await import("../config/prisma.js")
const { UPLOADS_DIR } = await import("../routes/uploadRoutes.js")
const server = app.listen(0, "127.0.0.1")
let originUrl: string
let baseUrl: string
const password = "catalog-test-password"
let adminToken: string
let adminUserId: string
let customerToken: string
const createdProductIds: string[] = []
const createdCategoryIds: string[] = []
const uploadedFiles: string[] = []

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
    originUrl = `http://127.0.0.1:${bound.port}`
    baseUrl = `${originUrl}/api`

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
        if (createdCategoryIds.length > 0) {
            await prisma.category.deleteMany({ where: { id: { in: createdCategoryIds } } })
        }
        await prisma.user.deleteMany({ where: { email: { contains: `-${runId}@example.com` } } })
        for (const filename of uploadedFiles) {
            await fs.rm(path.join(UPLOADS_DIR, filename), { force: true })
        }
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


test("E02-REQ-05 & E02-REQ-08: admin manages categories and shoppers browse active categories, filtered products, and flash deals", async () => {
    const slugA = `fresh-produce-${runId.slice(0, 6)}`
    const slugB = `inactive-cat-${runId.slice(0, 6)}`

    const createCatA = await request(
        "/categories",
        "POST",
        {
            name: `Fresh Produce ${runId.slice(0, 4)}`,
            slug: slugA,
            description: "Daily harvest",
            sortOrder: 1,
            isActive: true,
        },
        adminToken,
    )
    assert.equal(createCatA.status, 201)
    const catA = createCatA.body.category
    createdCategoryIds.push(catA.id)
    assert.equal(catA.slug, slugA)
    assert.equal(catA.isActive, true)

    // Duplicate slug -> 409
    const dupCat = await request(
        "/categories",
        "POST",
        { name: "Duplicate Produce", slug: slugA },
        adminToken,
    )
    assert.equal(dupCat.status, 409)
    assert.ok(dupCat.body.fieldErrors.slug.length)

    // Inactive category
    const createCatB = await request(
        "/categories",
        "POST",
        { name: `Hidden Cat ${runId.slice(0, 4)}`, slug: slugB, isActive: false },
        adminToken,
    )
    assert.equal(createCatB.status, 201)
    const catB = createCatB.body.category
    createdCategoryIds.push(catB.id)

    // Shopper GET /api/categories returns only active
    const publicCats = await request("/categories")
    assert.equal(publicCats.status, 200)
    assert.ok(publicCats.body.categories.some((c: { id: string }) => c.id === catA.id))
    assert.ok(!publicCats.body.categories.some((c: { id: string }) => c.id === catB.id))

    // Non-admin passing includeInactive=true still only sees active
    const nonAdminInclude = await request("/categories?includeInactive=true", "GET", undefined, customerToken)
    assert.equal(nonAdminInclude.status, 200)
    assert.ok(!nonAdminInclude.body.categories.some((c: { id: string }) => c.id === catB.id))

    // Admin passing includeInactive=true sees inactive too
    const adminCats = await request("/categories?includeInactive=true", "GET", undefined, adminToken)
    assert.equal(adminCats.status, 200)
    assert.ok(adminCats.body.categories.some((c: { id: string }) => c.id === catB.id))

    // Update category
    const updateCat = await request(
        `/categories/${catA.id}`,
        "PUT",
        { name: `Updated Produce ${runId.slice(0, 4)}`, description: "Updated harvest" },
        adminToken,
    )
    assert.equal(updateCat.status, 200)
    assert.equal(updateCat.body.category.description, "Updated harvest")

    // Auto-generated slug when slug is omitted on POST /api/categories
    const autoSlugCatRes = await request(
        "/categories",
        "POST",
        {
            name: `Fresh Herbs & Spices ${runId.slice(0, 4)}`,
            description: "Auto slug test",
        },
        adminToken,
    )
    assert.equal(autoSlugCatRes.status, 201)
    const autoSlugCat = autoSlugCatRes.body.category
    createdCategoryIds.push(autoSlugCat.id)
    assert.equal(autoSlugCat.slug, `fresh-herbs-spices-${runId.slice(0, 4)}`)

    // Out-of-range sortOrder & unsafe image URL -> 400
    assert.equal(
        (await request("/categories", "POST", { name: "Overflow", slug: `overflow-${runId.slice(0, 6)}`, sortOrder: 2_147_483_648 }, adminToken)).status,
        400,
    )
    assert.equal(
        (await request("/categories", "POST", { name: "BadImg", slug: `badimg-${runId.slice(0, 6)}`, image: "javascript:alert(1)" }, adminToken)).status,
        400,
    )

    // Duplicate slug on PUT /api/categories/:id -> 409
    const dupSlugPut = await request(
        `/categories/${catA.id}`,
        "PUT",
        { slug: slugB },
        adminToken,
    )
    assert.equal(dupSlugPut.status, 409)
    assert.ok(dupSlugPut.body.fieldErrors.slug.length)

    // Out-of-range sortOrder on PUT -> 400
    assert.equal(
        (await request(`/categories/${catA.id}`, "PUT", { sortOrder: -2_147_483_649 }, adminToken)).status,
        400,
    )

    // Missing category update -> 404
    const missingCat = await request(`/categories/${randomUUID()}`, "PUT", { name: "Ghost" }, adminToken)
    assert.equal(missingCat.status, 404)

    // Active stocked non-flash-deal product with high originalPrice (must be excluded from flash deals)
    const regularStockedRes = await request(
        "/products",
        "POST",
        {
            name: `Regular HighPrice ${runId.slice(0, 6)}`,
            categoryId: catA.id,
            inventoryMode: "PREPACKED",
            basePortionSize: 1,
            portionUnit: "pack",
            priceKobo: 110000,
            originalPrice: 2000,
            initialStock: 10,
            isFlashDeal: false,
        },
        adminToken,
    )
    assert.equal(regularStockedRes.status, 201)
    const regularStocked = regularStockedRes.body.product
    createdProductIds.push(regularStocked.id)

    // Create active flash-deal product, zero-available flash-deal product, and inactive flash-deal product
    const activeDealRes = await request(
        "/products",
        "POST",
        {
            name: `Deal Tomatoes ${runId.slice(0, 6)}`,
            categoryId: catA.id,
            inventoryMode: "PREPACKED",
            basePortionSize: 1,
            portionUnit: "basket",
            priceKobo: 120000,
            originalPrice: 1500,
            initialStock: 5,
            isFlashDeal: true,
        },
        adminToken,
    )
    assert.equal(activeDealRes.status, 201)
    const activeDeal = activeDealRes.body.product
    createdProductIds.push(activeDeal.id)
    assert.equal(activeDeal.categoryId, catA.id)
    assert.equal(activeDeal.category, slugA)
    assert.equal(activeDeal.isAvailable, true)
    assert.equal(activeDeal.isFlashDeal, true)

    const reservedOutDealRes = await request(
        "/products",
        "POST",
        {
            name: `ReservedOut Deal ${runId.slice(0, 6)}`,
            categoryId: catA.id,
            inventoryMode: "PREPACKED",
            basePortionSize: 1,
            portionUnit: "pack",
            priceKobo: 90000,
            originalPrice: 1200,
            initialStock: 3,
            isFlashDeal: true,
        },
        adminToken,
    )
    assert.equal(reservedOutDealRes.status, 201)
    const reservedOutDeal = reservedOutDealRes.body.product
    createdProductIds.push(reservedOutDeal.id)
    await prisma.inventoryBalance.update({
        where: { productId: reservedOutDeal.id },
        data: { reserved: 3 },
    })

    const inactiveDealRes = await request(
        "/products",
        "POST",
        {
            name: `Inactive Deal ${runId.slice(0, 6)}`,
            categoryId: catA.id,
            inventoryMode: "PREPACKED",
            basePortionSize: 1,
            portionUnit: "pack",
            priceKobo: 70000,
            originalPrice: 1000,
            initialStock: 4,
            isActive: false,
            isFlashDeal: true,
        },
        adminToken,
    )
    assert.equal(inactiveDealRes.status, 201)
    const inactiveDeal = inactiveDealRes.body.product
    createdProductIds.push(inactiveDeal.id)
    assert.equal(inactiveDeal.isActive, false)
    assert.equal(inactiveDeal.isAvailable, false)

    // Flash deals return only active flash-deal products with available > 0
    const dealsRes = await request("/products/flash-deals")
    assert.equal(dealsRes.status, 200)
    const dealIds = dealsRes.body.products.map((p: { id: string }) => p.id)
    assert.ok(dealIds.includes(activeDeal.id))
    assert.ok(!dealIds.includes(reservedOutDeal.id))
    assert.ok(!dealIds.includes(inactiveDeal.id))
    assert.ok(!dealIds.includes(regularStocked.id))

    // Zero-available product detail reports isAvailable: false
    const zeroAvailDetail = await request(`/products/${reservedOutDeal.id}`)
    assert.equal(zeroAvailDetail.status, 200)
    assert.equal(zeroAvailDetail.body.product.isActive, true)
    assert.equal(zeroAvailDetail.body.product.inventory.available, 0)
    assert.equal(zeroAvailDetail.body.product.isAvailable, false)

    // Filtered catalog by category hides inactive for shoppers (even with includeInactive=true)
    const catList = await request(`/products?category=${encodeURIComponent(slugA)}`)
    assert.equal(catList.status, 200)
    const catListIds = catList.body.products.map((p: { id: string }) => p.id)
    assert.ok(catListIds.includes(activeDeal.id))
    assert.ok(!catListIds.includes(inactiveDeal.id))

    const unauthIncludeProducts = await request(`/products?category=${encodeURIComponent(slugA)}&includeInactive=true`)
    assert.equal(unauthIncludeProducts.status, 200)
    assert.ok(!unauthIncludeProducts.body.products.some((p: { id: string }) => p.id === inactiveDeal.id))

    const customerIncludeProducts = await request(
        `/products?category=${encodeURIComponent(slugA)}&includeInactive=true`,
        "GET",
        undefined,
        customerToken,
    )
    assert.equal(customerIncludeProducts.status, 200)
    assert.ok(!customerIncludeProducts.body.products.some((p: { id: string }) => p.id === inactiveDeal.id))

    const adminCatList = await request(`/products?category=${encodeURIComponent(slugA)}&includeInactive=true`, "GET", undefined, adminToken)
    assert.equal(adminCatList.status, 200)
    assert.ok(adminCatList.body.products.some((p: { id: string }) => p.id === inactiveDeal.id))

    // Positive search match, whitespace " all " category, and non-finite/whitespace price filters
    const positiveSearch = await request(`/products?search=${encodeURIComponent(`Deal Tomatoes ${runId.slice(0, 6)}`)}`)
    assert.equal(positiveSearch.status, 200)
    assert.ok(positiveSearch.body.products.some((p: { id: string }) => p.id === activeDeal.id))

    const paddedAllCat = await request(`/products?category=${encodeURIComponent(" all ")}`)
    assert.equal(paddedAllCat.status, 200)
    assert.ok(paddedAllCat.body.products.some((p: { id: string }) => p.id === activeDeal.id))

    const infinitePrice = await request("/products?minPrice=Infinity&maxPrice=-Infinity")
    assert.equal(infinitePrice.status, 200)
    assert.ok(infinitePrice.body.products.some((p: { id: string }) => p.id === activeDeal.id))

    // Renaming a category slug cascades to linked products
    const renamedSlugA = `renamed-produce-${runId.slice(0, 6)}`
    const renameCatRes = await request(
        `/categories/${catA.id}`,
        "PUT",
        { slug: renamedSlugA },
        adminToken,
    )
    assert.equal(renameCatRes.status, 200)
    assert.equal(renameCatRes.body.category.slug, renamedSlugA)

    const newSlugProducts = await request(`/products?category=${encodeURIComponent(renamedSlugA)}`)
    assert.equal(newSlugProducts.status, 200)
    const renamedDeal = newSlugProducts.body.products.find((p: { id: string }) => p.id === activeDeal.id)
    assert.ok(renamedDeal)
    assert.equal(renamedDeal.category, renamedSlugA)

    const oldSlugProducts = await request(`/products?category=${encodeURIComponent(slugA)}`)
    assert.equal(oldSlugProducts.status, 200)
    assert.ok(!oldSlugProducts.body.products.some((p: { id: string }) => p.id === activeDeal.id))

    // Empty match returns []
    const emptySearch = await request(`/products?search=no-such-item-${runId}`)
    assert.equal(emptySearch.status, 200)
    assert.deepEqual(emptySearch.body.products, [])
})

test("E02-REQ-06, E02-REQ-07, E02-REQ-08, E02-REQ-10: product detail, 404, validated PUT update, legacy sync, and INV-1/INV-2 guards", async () => {
    const sku1 = `EDIT-SKU-1-${runId.slice(0, 6)}`
    const sku2 = `EDIT-SKU-2-${runId.slice(0, 6)}`

    const p1Res = await request(
        "/products",
        "POST",
        {
            name: `Editable Beans ${runId.slice(0, 6)}`,
            sku: sku1,
            category: "grains-rice",
            inventoryMode: "BULK",
            basePortionSize: 500,
            portionUnit: "g",
            priceKobo: 100000,
            initialStock: 2000,
        },
        adminToken,
    )
    assert.equal(p1Res.status, 201)
    const p1 = p1Res.body.product
    createdProductIds.push(p1.id)

    const p2Res = await request(
        "/products",
        "POST",
        {
            name: `Other Beans ${runId.slice(0, 6)}`,
            sku: sku2,
            category: "grains-rice",
            inventoryMode: "PREPACKED",
            basePortionSize: 1,
            portionUnit: "bag",
            priceKobo: 150000,
            initialStock: 2,
        },
        adminToken,
    )
    assert.equal(p2Res.status, 201)
    createdProductIds.push(p2Res.body.product.id)

    // E02-REQ-06: GET /api/products/:id returns full product with availability
    const detailRes = await request(`/products/${p1.id}`)
    assert.equal(detailRes.status, 200)
    assert.equal(detailRes.body.product.id, p1.id)
    assert.equal(detailRes.body.product.priceKobo, 100000)
    assert.equal(detailRes.body.product.isActive, true)
    assert.equal(detailRes.body.product.isAvailable, true)

    // E02-REQ-07: Missing product returns 404
    const missingDetail = await request(`/products/${randomUUID()}`)
    assert.equal(missingDetail.status, 404)
    assert.equal(missingDetail.body.message, "Product Not Found")

    // E02-REQ-08: Valid PUT updates fields and syncs legacy price/unit without mutating inventory
    const updatedRes = await request(
        `/products/${p1.id}`,
        "PUT",
        {
            name: `Updated Beans ${runId.slice(0, 6)}`,
            priceKobo: 125000,
            basePortionSize: 250,
            portionUnit: "g",
            isFlashDeal: true,
        },
        adminToken,
    )
    assert.equal(updatedRes.status, 200)
    assert.equal(updatedRes.body.product.priceKobo, 125000)
    assert.equal(updatedRes.body.product.price, 1250)
    assert.equal(updatedRes.body.product.unit, "250 g")
    assert.equal(updatedRes.body.product.inventory.onHand, 2000)
    assert.equal(updatedRes.body.product.isFlashDeal, true)

    // INV-1 violations & unsafe image / unlinking categoryId without category on PUT -> 400
    assert.equal((await request(`/products/${p1.id}`, "PUT", { priceKobo: 0 }, adminToken)).status, 400)
    assert.equal((await request(`/products/${p1.id}`, "PUT", { basePortionSize: 0 }, adminToken)).status, 400)
    assert.equal((await request(`/products/${p1.id}`, "PUT", { portionUnit: "kg" }, adminToken)).status, 400)
    assert.equal((await request(`/products/${p1.id}`, "PUT", { image: "javascript:alert(1)" }, adminToken)).status, 400)
    assert.equal((await request(`/products/${p1.id}`, "PUT", { categoryId: null }, adminToken)).status, 400)

    // INV-2 violation: direct stock mutation on PUT -> 400
    assert.equal((await request(`/products/${p1.id}`, "PUT", { stock: 9999 }, adminToken)).status, 400)
    const balanceAfter = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: p1.id } })
    assert.equal(balanceAfter.onHand, 2000)

    // Duplicate SKU on PUT -> 409
    const dupSkuPut = await request(`/products/${p1.id}`, "PUT", { sku: sku2 }, adminToken)
    assert.equal(dupSkuPut.status, 409)
    assert.ok(dupSkuPut.body.fieldErrors.sku.length)

    // E02-REQ-10: Deactivating sets isAvailable = false
    const deactivatedRes = await request(`/products/${p1.id}`, "PUT", { isActive: false }, adminToken)
    assert.equal(deactivatedRes.status, 200)
    assert.equal(deactivatedRes.body.product.isActive, false)
    assert.equal(deactivatedRes.body.product.isAvailable, false)
})

test("E02-REQ-09 & INV-3: admin uploads valid image via POST /api/upload, invalid files get 400, non-admin/unauth denied", async () => {
    // 1x1 transparent PNG
    const pngBytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64",
    )

    async function uploadFile(file: Blob | null, filename: string, token?: string) {
        const form = new FormData()
        if (file) {
            form.append("image", file, filename)
        }
        const response = await fetch(`${baseUrl}/upload`, {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            body: form,
        })
        return { status: response.status, body: await response.json() }
    }

    // Unauthenticated -> 401
    const unauthUpload = await uploadFile(new Blob([pngBytes], { type: "image/png" }), "test.png")
    assert.equal(unauthUpload.status, 401)

    // Customer -> 403
    const customerUpload = await uploadFile(new Blob([pngBytes], { type: "image/png" }), "test.png", customerToken)
    assert.equal(customerUpload.status, 403)

    // Missing file -> 400
    const missingUpload = await uploadFile(null, "none.png", adminToken)
    assert.equal(missingUpload.status, 400)

    // Non-image file -> 400
    const textUpload = await uploadFile(new Blob(["hello"], { type: "text/plain" }), "note.txt", adminToken)
    assert.equal(textUpload.status, 400)

    // Oversized file (> 5 MB) -> 400
    const oversized = new Blob([Buffer.alloc(5 * 1024 * 1024 + 10)], { type: "image/png" })
    const bigUpload = await uploadFile(oversized, "huge.png", adminToken)
    assert.equal(bigUpload.status, 400)

    // 0-byte image file -> 400
    const emptyUpload = await uploadFile(new Blob([], { type: "image/png" }), "empty.png", adminToken)
    assert.equal(emptyUpload.status, 400)

    // Spoofed MIME (HTML bytes with image/png Content-Type) -> 400
    const spoofedUpload = await uploadFile(new Blob(["<script>alert(1)</script>"], { type: "image/png" }), "fake.png", adminToken)
    assert.equal(spoofedUpload.status, 400)

    // Wrong form field name -> 400 with field-specific message (not MIME error)
    const wrongFieldForm = new FormData()
    wrongFieldForm.append("file", new Blob([pngBytes], { type: "image/png" }), "wrong.png")
    const wrongFieldRes = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: wrongFieldForm,
    })
    assert.equal(wrongFieldRes.status, 400)
    const wrongFieldBody = await wrongFieldRes.json()
    assert.match(wrongFieldBody.message, /image/i)
    assert.doesNotMatch(wrongFieldBody.message, /PNG, JPEG, and WebP/)

    // Valid PNG as admin -> 200 and reachable at imageUrl with nosniff header
    const validUpload = await uploadFile(new Blob([pngBytes], { type: "image/png" }), "valid.png", adminToken)
    assert.equal(validUpload.status, 200)
    assert.ok(typeof validUpload.body.imageUrl === "string" && validUpload.body.imageUrl.startsWith("/uploads/"))
    uploadedFiles.push(path.basename(validUpload.body.imageUrl))

    const fetchedImage = await fetch(`${originUrl}${validUpload.body.imageUrl}`)
    assert.equal(fetchedImage.status, 200)
    assert.equal(fetchedImage.headers.get("x-content-type-options"), "nosniff")
    const fetchedBuf = Buffer.from(await fetchedImage.arrayBuffer())
    assert.deepEqual(fetchedBuf, pngBytes)

    // Valid JPEG and WebP magic-byte uploads -> 200
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
    const jpegUpload = await uploadFile(new Blob([jpegBytes], { type: "image/jpeg" }), "valid.jpg", adminToken)
    assert.equal(jpegUpload.status, 200)
    assert.ok(jpegUpload.body.imageUrl.endsWith(".jpg"))
    uploadedFiles.push(path.basename(jpegUpload.body.imageUrl))

    const webpBytes = Buffer.from("RIFF\x1a\x00\x00\x00WEBPVP8 ", "latin1")
    const webpUpload = await uploadFile(new Blob([webpBytes], { type: "image/webp" }), "valid.webp", adminToken)
    assert.equal(webpUpload.status, 200)
    assert.ok(webpUpload.body.imageUrl.endsWith(".webp"))
    uploadedFiles.push(path.basename(webpUpload.body.imageUrl))

    // INV-3 on category and product PUT routes
    assert.equal((await request("/categories", "POST", { name: "Blocked", slug: `blocked-${runId.slice(0, 6)}` })).status, 401)
    assert.equal((await request("/categories", "POST", { name: "Blocked", slug: `blocked-${runId.slice(0, 6)}` }, customerToken)).status, 403)
    assert.equal((await request(`/categories/${randomUUID()}`, "PUT", { name: "Blocked" })).status, 401)
    assert.equal((await request(`/categories/${randomUUID()}`, "PUT", { name: "Blocked" }, customerToken)).status, 403)
    assert.equal((await request(`/products/${randomUUID()}`, "PUT", { name: "Blocked" })).status, 401)
    assert.equal((await request(`/products/${randomUUID()}`, "PUT", { name: "Blocked" }, customerToken)).status, 403)
    assert.equal((await request(`/products/${randomUUID()}`, "DELETE")).status, 401)
    assert.equal((await request(`/products/${randomUUID()}`, "DELETE", undefined, customerToken)).status, 403)
})

test("Review patches: reserved stock sync, INT4 bounds, delta=0 guard, bulk unit normalization, concurrency/legacy fallback, PUT/DELETE 404, and audit Restrict FK", async () => {
    const PG_INT4_MAX = 2_147_483_647

    // Bulk unit normalization ("ML" -> "ml")
    const oilRes = await request(
        "/products",
        "POST",
        {
            name: `Palm Oil ${runId.slice(0, 6)}`,
            category: "oils",
            inventoryMode: "BULK",
            basePortionSize: 250,
            portionUnit: "ML",
            priceKobo: 120000,
            initialStock: 2000,
        },
        adminToken,
    )
    assert.equal(oilRes.status, 201)
    const oilId = oilRes.body.product.id
    createdProductIds.push(oilId)
    assert.equal(oilRes.body.product.portionUnit, "ml")
    assert.equal(oilRes.body.product.unit, "250 ml")

    // Available-stock calculation and Product.stock sync when reserved > 0 (negative DELTA + SET + exact boundary)
    await prisma.inventoryBalance.update({
        where: { productId: oilId },
        data: { reserved: 1000 },
    })

    const negDeltaRes = await request(
        `/products/${oilId}/stock-adjustments`,
        "POST",
        { mode: "DELTA", delta: -500, reason: "Spillage write-off" },
        adminToken,
    )
    assert.equal(negDeltaRes.status, 200)
    assert.equal(negDeltaRes.body.product.inventory.onHand, 1500)
    assert.equal(negDeltaRes.body.product.inventory.reserved, 1000)
    assert.equal(negDeltaRes.body.product.inventory.available, 500)
    assert.equal(negDeltaRes.body.product.stock, 500)

    const fetchedOil = await request(`/products/${oilId}`)
    assert.equal(fetchedOil.status, 200)
    assert.equal(fetchedOil.body.product.stock, 500)
    assert.equal(fetchedOil.body.product.inventory.available, 500)

    const dbOil = await prisma.product.findUniqueOrThrow({ where: { id: oilId } })
    assert.equal(dbOil.stock, 500)

    // Exact boundary: newOnHand === reserved -> available = 0
    const exactBoundaryRes = await request(
        `/products/${oilId}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: 1000, reason: "Match reserved exactly" },
        adminToken,
    )
    assert.equal(exactBoundaryRes.status, 200)
    assert.equal(exactBoundaryRes.body.product.inventory.onHand, 1000)
    assert.equal(exactBoundaryRes.body.product.inventory.available, 0)
    assert.equal(exactBoundaryRes.body.product.stock, 0)

    // Exact boundary: newOnHand === 0 when reserved === 0
    await prisma.inventoryBalance.update({
        where: { productId: oilId },
        data: { reserved: 0 },
    })
    const zeroBoundaryRes = await request(
        `/products/${oilId}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: 0, reason: "Cleared stock" },
        adminToken,
    )
    assert.equal(zeroBoundaryRes.status, 200)
    assert.equal(zeroBoundaryRes.body.product.inventory.onHand, 0)
    assert.equal(zeroBoundaryRes.body.product.stock, 0)

    // DELTA with delta: 0 rejected with 400
    const zeroDeltaRes = await request(
        `/products/${oilId}/stock-adjustments`,
        "POST",
        { mode: "DELTA", delta: 0, reason: "No-op" },
        adminToken,
    )
    assert.equal(zeroDeltaRes.status, 400)
    assert.ok(zeroDeltaRes.body.fieldErrors.delta?.length)

    // INT4 bounds enforced with 400 (create + stock adjustment + overflow sum)
    assert.equal(
        (
            await request(
                "/products",
                "POST",
                {
                    name: "Overflow Price",
                    category: "oils",
                    inventoryMode: "PREPACKED",
                    basePortionSize: 1,
                    portionUnit: "pack",
                    priceKobo: PG_INT4_MAX + 1,
                    initialStock: 0,
                },
                adminToken,
            )
        ).status,
        400,
    )
    assert.equal(
        (
            await request(
                `/products/${oilId}/stock-adjustments`,
                "POST",
                { mode: "SET", quantity: PG_INT4_MAX + 1, reason: "Overflow set" },
                adminToken,
            )
        ).status,
        400,
    )
    const highSet = await request(
        `/products/${oilId}/stock-adjustments`,
        "POST",
        { mode: "SET", quantity: PG_INT4_MAX - 10, reason: "Near max" },
        adminToken,
    )
    assert.equal(highSet.status, 200)
    const overflowDelta = await request(
        `/products/${oilId}/stock-adjustments`,
        "POST",
        { mode: "DELTA", delta: 100, reason: "Overflow sum" },
        adminToken,
    )
    assert.equal(overflowDelta.status, 400)
    assert.ok(overflowDelta.body.fieldErrors.delta?.length)

    // Legacy product without InventoryBalance + concurrent stock adjustments (no P2002 race)
    const legacyProduct = await prisma.product.create({
        data: {
            name: `Legacy Garri ${runId.slice(0, 6)}`,
            price: 500,
            priceKobo: 50000,
            image: "",
            category: "grains-rice",
            unit: "500 g",
            inventoryMode: "BULK",
            basePortionSize: 500,
            portionUnit: "g",
            stock: 100,
        },
    })
    createdProductIds.push(legacyProduct.id)

    const concurrent = await Promise.all([
        request(
            `/products/${legacyProduct.id}/stock-adjustments`,
            "POST",
            { mode: "DELTA", delta: 200, reason: "Concurrent restock A" },
            adminToken,
        ),
        request(
            `/products/${legacyProduct.id}/stock-adjustments`,
            "POST",
            { mode: "DELTA", delta: 300, reason: "Concurrent restock B" },
            adminToken,
        ),
    ])
    assert.equal(concurrent[0].status, 200)
    assert.equal(concurrent[1].status, 200)
    const legacyBalance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId: legacyProduct.id } })
    assert.equal(legacyBalance.onHand, 600)
    assert.equal(await prisma.stockAdjustment.count({ where: { productId: legacyProduct.id } }), 2)

    // PUT & DELETE 404 on unknown ID, and DELETE succeeds as admin
    assert.equal((await request(`/products/${randomUUID()}`, "PUT", { name: "Ghost" }, adminToken)).status, 404)
    assert.equal((await request(`/products/${randomUUID()}`, "DELETE", undefined, adminToken)).status, 404)

    // StockAdjustment.adminUserId ON DELETE RESTRICT prevents deleting admin with audit history
    await assert.rejects(
        prisma.user.delete({ where: { id: adminUserId } }),
        /StockAdjustment_adminUserId_fkey|Foreign key constraint/i,
    )

    // Deleting a product succeeds as admin
    const delRes = await request(`/products/${legacyProduct.id}`, "DELETE", undefined, adminToken)
    assert.equal(delRes.status, 200)
    assert.equal(await prisma.product.findUnique({ where: { id: legacyProduct.id } }), null)
})
