import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { readFile } from "node:fs/promises"
import { after, before, test } from "node:test"
import bcrypt from "bcrypt"
import jwt from "jsonwebtoken"

const databaseUrl = process.env.TEST_DATABASE_URL
assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database")
process.env.DATABASE_URL = databaseUrl
const secret = randomUUID()
process.env.JWT_SECRET = secret
const runId = randomUUID()
const email = (name: string) => `${name}-${runId}@example.com`
const reserved = email("staff")
const courierAdmin = email("courier-admin")
process.env.ADMIN_EMAILS = ` ${reserved.toUpperCase()} , ${courierAdmin} `

const { app } = await import("../server.js")
const { prisma } = await import("../config/prisma.js")
const server = app.listen(0, "127.0.0.1")
let baseUrl: string
const password = "customer-password"
const address = { label: "Home", address: "10 Market Street", city: "Lagos", state: "Lagos", zip: "100001" }

before(async () => {
    await once(server, "listening")
    const bound = server.address()
    assert.ok(bound && typeof bound === "object")
    baseUrl = `http://127.0.0.1:${bound.port}/api`
})

after(async () => {
    try {
        await prisma.deliveryPartner.deleteMany({ where: { email: { contains: `-${runId}@example.com` } } })
        await prisma.user.deleteMany({ where: { email: { contains: `-${runId}@example.com` } } })
    } finally {
        await Promise.all([
            prisma.$disconnect(),
            new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
        ])
    }
})

test("admins provision couriers and deactivation permanently revokes their sessions", async () => {
    const route = "/admin/couriers"
    const courierEmail = email("courier")
    const details = {
        name: "Courier", email: ` ${courierEmail.toUpperCase()} `, phone: "+2348000000000",
        vehicleType: "bike", password: "courier-password",
    }
    await prisma.user.create({ data: { name: "Admin", email: courierAdmin, password: await bcrypt.hash(password, 10) } })
    const staff = await request("/auth/login", "POST", { email: courierAdmin, password })
    assert.equal(staff.status, 200)
    const adminToken = staff.body.token
    const shopper = await customer("courier")

    assert.equal((await request(route)).status, 401)
    assert.equal((await request(route, "GET", undefined, shopper.token)).status, 403)
    assert.equal((await request(route, "POST", details, shopper.token)).status, 403)
    assert.equal((await request(route, "POST", { ...details, role: "admin" }, adminToken)).status, 400)
    assert.equal((await request(route, "POST", { ...details, isActive: false }, adminToken)).status, 400)
    assert.equal((await request(route, "POST", { ...details, password: "😀".repeat(19) }, adminToken)).status, 400)
    const created = await request(route, "POST", details, adminToken)
    assert.equal(created.status, 201)
    const courier = created.body.courier
    assert.equal(courier.email, courierEmail)
    assert.equal(courier.isActive, true)
    assert.equal("password" in courier, false)
    assert.equal("sessionVersion" in courier, false)
    const stored = await prisma.deliveryPartner.findUniqueOrThrow({ where: { id: courier.id } })
    assert.notEqual(stored.password, details.password)
    assert.equal(await bcrypt.compare(details.password, stored.password), true)
    const duplicate = await request(route, "POST", { ...details, email: courierEmail }, adminToken)
    assert.equal(duplicate.status, 409)
    assert.ok(duplicate.body.fieldErrors.email.length)
    const listed = await request(route, "GET", undefined, adminToken)
    assert.equal(listed.status, 200)
    assert.deepEqual(listed.body.couriers.find((entry: { id: string }) => entry.id === courier.id), courier)

    const courierLogin = () => request("/auth/login", "POST", {
        email: details.email, password: details.password, role: "courier",
    })
    assert.equal((await request("/auth/login", "POST", { email: courierEmail, password: details.password })).status, 401)
    assert.equal((await request("/auth/login", "POST", { email: courierEmail, password, role: "courier" })).status, 401)
    assert.equal((await request("/auth/login", "POST", { email: courierAdmin, password, role: "courier" })).status, 401)
    assert.equal((await request("/addresses", "GET", undefined, adminToken)).status, 403)
    assert.equal((await request("/orders", "GET", undefined, adminToken)).status, 403)
    assert.equal((await request("/orders", "POST", { items: [] }, adminToken)).status, 403)
    assert.equal((await request(`/orders/${randomUUID()}`, "GET", undefined, adminToken)).status, 404)
    assert.equal((await request(`/orders/${randomUUID()}/location`, "GET", undefined, adminToken)).status, 404)
    const login = await courierLogin()
    assert.equal(login.status, 200)
    assert.deepEqual(login.body.user, { id: courier.id, name: details.name, email: courierEmail, role: "courier", isAdmin: false })
    const token = login.body.token
    const session = await request("/auth/me", "GET", undefined, token)
    assert.equal(session.status, 200)
    assert.deepEqual(session.body.user, login.body.user)

    for (const payload of [
        { id: courier.id, role: "courier" },
        { id: courier.id, role: "courier", version: -1 },
        { id: courier.id, role: "admin", version: 0 },
    ]) {
        const badToken = jwt.sign(payload, secret)
        assert.equal((await request("/auth/me", "GET", undefined, badToken)).status, 401)
        assert.equal((await request("/addresses", "GET", undefined, badToken)).status, 401)
    }

    const path = `${route}/${courier.id}`
    const changeStatus = (isActive: boolean, authToken = adminToken) =>
        request(path, "PATCH", { isActive }, authToken)
    assert.equal((await request(route, "GET", undefined, token)).status, 403)
    assert.equal((await request(route, "POST", details, token)).status, 403)
    assert.equal((await request("/addresses", "GET", undefined, token)).status, 403)
    assert.equal((await request("/orders", "GET", undefined, token)).status, 403)
    assert.equal((await request("/orders/all", "GET", undefined, token)).status, 403)
    assert.equal((await changeStatus(false, token)).status, 403)
    assert.equal((await changeStatus(false, shopper.token)).status, 403)
    assert.equal((await request(path, "PATCH", { isActive: "false" }, adminToken)).status, 400)
    assert.equal((await request(`${route}/${randomUUID()}`, "PATCH", { isActive: false }, adminToken)).status, 404)

    const disabled = await changeStatus(false)
    assert.equal(disabled.status, 200)
    assert.equal(disabled.body.courier.isActive, false)
    assert.equal((await request("/auth/me", "GET", undefined, token)).status, 401)
    assert.equal((await courierLogin()).status, 401)
    assert.equal((await changeStatus(true)).body.courier.isActive, true)
    assert.equal((await request("/auth/me", "GET", undefined, token)).status, 401)
    const fresh = await courierLogin()
    assert.equal(fresh.status, 200)
    assert.equal((await request("/auth/me", "GET", undefined, fresh.body.token)).status, 200)
    assert.equal((await request("/auth/me", "GET", undefined, shopper.token)).status, 200)
})

async function request(path: string, method = "GET", body?: unknown, token?: string, headers?: Record<string, string>) {
    const response = await fetch(baseUrl + path, {
        method,
        headers: {
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, body: response.status === 204 ? null : await response.json() }
}

function register(address: string) {
    return request("/auth/register", "POST", { name: "Shopper", email: address, password })
}

async function customer(name: string) {
    const result = await register(email(name))
    assert.equal(result.status, 201)
    return result.body as { token: string; user: { id: string } }
}

test("registration, login and session lookup return a safe normalized customer session", async () => {
    const normalizedEmail = email("session")
    const registered = await register(` ${normalizedEmail.toUpperCase()} `)
    assert.equal(registered.status, 201)
    assert.equal(registered.body.user.email, normalizedEmail)
    assert.equal(registered.body.user.isAdmin, false)
    assert.equal(typeof registered.body.token, "string")

    const login = await request("/auth/login", "POST", { email: normalizedEmail, password })
    assert.equal(login.status, 200)
    assert.equal(typeof login.body.token, "string")
    const session = await request("/auth/me", "GET", undefined, login.body.token)
    assert.equal(session.status, 200)
    for (const result of [registered, login, session]) {
        assert.deepEqual(Object.keys(result.body.user).sort(),
            ["avatar", "createdAt", "email", "id", "isAdmin", "name", "phone", "updatedAt"])
        assert.deepEqual(result.body.user, registered.body.user)
    }
    assert.equal((await request("/auth/login", "POST", { email: normalizedEmail, password: "incorrect" })).status, 401)
})

test("reserved and racing duplicate emails return the same email field error", async () => {
    const reservedResult = await register(reserved)
    assert.equal(reservedResult.status, 400)
    assert.ok(reservedResult.body.fieldErrors.email.length)
    assert.equal(await prisma.user.count({ where: { email: reserved } }), 0)

    await prisma.user.create({ data: { name: "Staff", email: reserved, password: await bcrypt.hash(password, 10) } })
    const staff = await request("/auth/login", "POST", { email: reserved, password })
    assert.equal(staff.status, 200)
    assert.equal(staff.body.user.isAdmin, true)

    const duplicate = email("duplicate")
    const results = await Promise.all([register(duplicate), register(` ${duplicate.toUpperCase()} `)])
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 400])
    assert.deepEqual(results.find(({ status }) => status === 400)?.body, reservedResult.body)
    assert.equal(await prisma.user.count({ where: { email: duplicate } }), 1)
})

test("the database rejects duplicate and non-normalized customer emails", async () => {
    const canonical = email("db-unique")
    const data = { name: "Shopper", email: canonical, password: await bcrypt.hash(password, 10) }
    await prisma.user.create({ data })
    await assert.rejects(prisma.user.create({ data }), { code: "P2002" })
    await assert.rejects(prisma.user.create({ data: { ...data, email: canonical.toUpperCase() } }))
    await assert.rejects(prisma.user.create({ data: { ...data, email: ` ${canonical} ` } }))
    assert.equal(await prisma.user.count({ where: { email: canonical } }), 1)
})

test("invalid forms return field errors and do not write", async () => {
    const invalidBody = await request("/auth/register", "POST", "invalid")
    assert.equal(invalidBody.status, 400)
    assert.ok(invalidBody.body.fieldErrors.form.length)
    const invalidRegistration = await request("/auth/register", "POST", { email: email("invalid"), password: 42 })
    assert.equal(invalidRegistration.status, 400)
    assert.ok(invalidRegistration.body.fieldErrors.name.length)
    assert.ok(invalidRegistration.body.fieldErrors.password.length)
    assert.equal(await prisma.user.count({ where: { email: email("invalid") } }), 0)
    const missingLogin = await request("/auth/login", "POST", {})
    assert.equal(missingLogin.status, 400)
    assert.ok(missingLogin.body.fieldErrors.email.length)

    const { token } = await customer("invalid-address")
    const invalidCreate = await request("/addresses", "POST", { ...address, city: " ", zip: 123 }, token)
    assert.equal(invalidCreate.status, 400)
    assert.ok(invalidCreate.body.fieldErrors.city.length)
    assert.ok(invalidCreate.body.fieldErrors.zip.length)
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [])

    const created = (await request("/addresses", "POST", address, token)).body.address
    for (const [patch, field] of [[{}, "form"], [{ isDefault: "true" }, "isDefault"], [{ userId: "foreign" }, "form"]] as const) {
        const invalid = await request(`/addresses/${created.id}`, "PATCH", patch, token)
        assert.equal(invalid.status, 400)
        assert.ok(invalid.body.fieldErrors[field].length)
    }
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [created])
})

test("missing, expired, invalid and deleted-user sessions are rejected on every private endpoint", async () => {
    const { token, user } = await customer("deleted")
    const created = await request("/addresses", "POST", address, token)
    assert.equal(created.status, 201)
    await prisma.user.delete({ where: { id: user.id } })
    const expired = jwt.sign({ id: user.id }, secret, { expiresIn: -1 })
    const missingId = jwt.sign({}, secret)
    for (const invalid of [undefined, expired, "invalid-token", missingId, token]) {
        const target = `/addresses/${created.body.address.id}`
        for (const [path, method, body] of [
            ["/auth/me", "GET"],
            ["/addresses", "GET"],
            ["/addresses", "POST", address],
            [target, "PATCH", { city: "Ikeja" }],
            [target, "DELETE"],
        ] as const) {
            const result = await request(path, method, body, invalid)
            assert.equal(result.status, 401)
            assert.deepEqual(Object.keys(result.body), ["message"])
        }
    }
})

test("addresses persist, stay owner-scoped and support clearing or deleting the default", async () => {
    const [{ token }, { token: stranger }] = await Promise.all([customer("owner"), customer("stranger")])
    const first = await request("/addresses", "POST", { ...address, isDefault: true }, token)
    assert.equal(first.status, 201)
    const home = first.body.address
    assert.deepEqual(home, { ...address, id: home.id, lat: null, lng: null, isDefault: true })
    const second = await request("/addresses", "POST", { ...address, label: "Work" }, token)
    assert.equal(second.status, 201)
    const work = second.body.address
    const homePath = `/addresses/${home.id}`
    const workPath = `/addresses/${work.id}`

    const ownAddress = await request("/addresses", "POST", { ...address, label: "Other", isDefault: true }, stranger)
    assert.equal(ownAddress.status, 201)
    assert.deepEqual((await request("/addresses", "GET", undefined, stranger)).body.addresses, [ownAddress.body.address])
    assert.equal((await request(homePath, "PATCH", { isDefault: true }, stranger)).status, 404)
    assert.equal((await request(homePath, "DELETE", undefined, stranger)).status, 404)
    assert.deepEqual((await request("/addresses", "GET", undefined, stranger)).body.addresses, [ownAddress.body.address])
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [home, work])

    const edited = await request(workPath, "PATCH", { city: "Ikeja", isDefault: true }, token)
    assert.equal(edited.status, 200)
    const updatedWork = { ...work, city: "Ikeja", isDefault: true }
    const updatedHome = { ...home, isDefault: false }
    assert.deepEqual(edited.body.address, updatedWork)
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [updatedWork, updatedHome])
    assert.deepEqual((await request("/addresses", "GET", undefined, stranger)).body.addresses, [ownAddress.body.address])
    assert.equal((await request(workPath, "PATCH", { isDefault: false }, token)).status, 200)
    assert.ok((await request("/addresses", "GET", undefined, token)).body.addresses.every(
        (address: { isDefault: boolean }) => !address.isDefault,
    ))
    assert.equal((await request(workPath, "PATCH", { isDefault: true }, token)).status, 200)
    assert.equal((await request(workPath, "DELETE", undefined, token)).status, 204)
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [updatedHome])
})

test("address creation retries are scoped, survive deletion, and reject payload changes", async () => {
    const [{ token }, other] = await Promise.all([customer("retry"), customer("retry-other")])
    const headers = { "Idempotency-Key": randomUUID() }
    const create = () => request("/addresses", "POST", address, token, headers)
    const [first, retry] = await Promise.all([create(), create()])
    assert.equal(first.status, 201)
    assert.deepEqual(retry, first)
    assert.equal((await request("/addresses", "POST", { ...address, label: "Different" }, token, headers)).status, 409)
    const distinct = await request("/addresses", "POST", address, token, { "Idempotency-Key": randomUUID() })
    assert.notEqual(distinct.body.address.id, first.body.address.id)
    const unrelated = await request("/addresses", "POST", address, other.token, headers)
    assert.equal(unrelated.status, 201)
    assert.notEqual(unrelated.body.address.id, first.body.address.id)
    assert.equal((await request(`/addresses/${first.body.address.id}`, "DELETE", undefined, token)).status, 204)
    assert.equal((await create()).status, 410)
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [distinct.body.address])
})

test("invalid address text and HTTP request bodies return field errors", async () => {
    const { token } = await customer("invalid-text")
    const invalid = await request("/addresses", "POST", { ...address, label: "Home\u0000" }, token)
    assert.equal(invalid.status, 400)
    assert.ok(invalid.body.fieldErrors.label.length)
    const oversized = await request("/auth/login", "POST", { password: "a".repeat(110_000) })
    assert.equal(oversized.status, 413)
    assert.ok(oversized.body.fieldErrors.form.length)
    const encoded = await request("/auth/login", "POST", {}, undefined, { "Content-Encoding": "unsupported" })
    assert.equal(encoded.status, 415)
    assert.ok(encoded.body.fieldErrors.form.length)
})

test("address migrations retain legacy coordinates and the newest default per owner", async () => {
    const migrations = await Promise.all([
        "20261206000100_nullable_address_coordinates",
        "20261206000200_one_default_address",
    ].map((name) => readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), "utf8")))
    await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`
            CREATE TEMP TABLE "Address" (
                "id" text PRIMARY KEY, "userId" text, "isDefault" boolean,
                "lat" double precision NOT NULL, "lng" double precision NOT NULL,
                "createdAt" integer, "updatedAt" integer
            ) ON COMMIT DROP`)
        await tx.$executeRaw`INSERT INTO "Address" VALUES
            ('older', 'owner', true, 1, 2, 1, 1),
            ('newer', 'owner', true, 3, 4, 2, 2),
            ('other', 'other-owner', true, 5, 6, 3, 3)`
        for (const migration of migrations) {
            for (const statement of migration.split(";").map((part) => part.trim())) {
                if (statement && statement !== "BEGIN" && statement !== "COMMIT") {
                    await tx.$executeRawUnsafe(statement)
                }
            }
        }
        await tx.$executeRaw`INSERT INTO "Address" VALUES ('unknown', 'owner', false, NULL, NULL, 4, 4)`
        assert.deepEqual(await tx.$queryRaw`SELECT "id", "isDefault", "lat", "lng" FROM "Address" ORDER BY "createdAt"`, [
            { id: "older", isDefault: false, lat: 1, lng: 2 },
            { id: "newer", isDefault: true, lat: 3, lng: 4 },
            { id: "other", isDefault: true, lat: 5, lng: 6 },
            { id: "unknown", isDefault: false, lat: null, lng: null },
        ])
    })
})

test("concurrent default creates and updates leave exactly one default", async () => {
    const { token } = await customer("concurrent")
    const created = await Promise.all(["Home", "Work"].map((label) =>
        request("/addresses", "POST", { ...address, label, isDefault: true }, token),
    ))
    assert.deepEqual(created.map(({ status }) => status), [201, 201])

    const verifyDefault = async () => {
        const list = await request("/addresses", "GET", undefined, token)
        assert.equal(list.status, 200)
        assert.equal(list.body.addresses.length, 2)
        assert.equal(list.body.addresses.filter((address: { isDefault: boolean }) => address.isDefault).length, 1)
    }
    await verifyDefault()
    const updated = await Promise.all(created.map(({ body }) =>
        request(`/addresses/${body.address.id}`, "PATCH", { isDefault: true }, token),
    ))
    assert.deepEqual(updated.map(({ status }) => status), [200, 200])
    await verifyDefault()
})

test("courier sessions migration normalizes legacy rows, coalesces null isActive, and rejects duplicates", async () => {
    await assert.rejects(
        prisma.deliveryPartner.create({
            data: {
                name: "Bad Email",
                email: ` Bad-${runId}@Example.com `,
                password: "hash",
                phone: "+2348000000001",
            },
        }),
        /DeliveryPartner_email_normalized_check/,
    )

    const migration = await readFile(
        new URL("../prisma/migrations/20261207000200_courier_sessions/migration.sql", import.meta.url),
        "utf8",
    )
    const statements = (migration.match(/DO \$\$[\s\S]*?END \$\$;|[^;]+;/g) ?? [])
        .map((part) => part.replace(/;\s*$/, "").trim())
        .filter((part) => part && part !== "BEGIN" && part !== "COMMIT")

    await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`
            CREATE TEMP TABLE "DeliveryPartner" (
                "id" text PRIMARY KEY, "email" text NOT NULL, "isActive" boolean
            ) ON COMMIT DROP`)
        await tx.$executeRaw`INSERT INTO "DeliveryPartner" VALUES
            ('c1', '  Legacy.Courier@Example.COM ', NULL),
            ('c2', 'active@example.com', true)`
        for (const statement of statements) {
            await tx.$executeRawUnsafe(statement)
        }
        assert.deepEqual(await tx.$queryRaw`SELECT "id", "email", "isActive", "sessionVersion" FROM "DeliveryPartner" ORDER BY "id"`, [
            { id: "c1", email: "legacy.courier@example.com", isActive: false, sessionVersion: 0 },
            { id: "c2", email: "active@example.com", isActive: true, sessionVersion: 0 },
        ])
        await assert.rejects(
            tx.$executeRaw`INSERT INTO "DeliveryPartner" VALUES ('c3', ' Upper@Example.com', true)`,
            /DeliveryPartner_email_normalized_check/,
        )
    })

    await assert.rejects(
        prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`
                CREATE TEMP TABLE "DeliveryPartner" (
                    "id" text PRIMARY KEY, "email" text NOT NULL, "isActive" boolean
                ) ON COMMIT DROP`)
            await tx.$executeRaw`INSERT INTO "DeliveryPartner" VALUES
                ('c1', 'dup@example.com', true),
                ('c2', ' DUP@Example.com ', false)`
            for (const statement of statements) {
                await tx.$executeRawUnsafe(statement)
            }
        }),
        /Resolve duplicate courier emails/,
    )
})
