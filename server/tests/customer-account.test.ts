import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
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
process.env.ADMIN_EMAILS = ` ${reserved.toUpperCase()} , `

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
        await prisma.user.deleteMany({ where: { email: { contains: `-${runId}@example.com` } } })
    } finally {
        await Promise.all([
            prisma.$disconnect(),
            new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
        ])
    }
})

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

test("legacy padded emails can sign in, block duplicate signup and do not gain staff access", async () => {
    const legacy = email("legacy")
    const hash = await bcrypt.hash(password, 10)
    await prisma.user.createMany({ data: [
        { name: "Legacy", email: `\t${legacy} \u00a0`, password: hash },
        { name: "Padded staff address", email: ` ${reserved} `, password: hash },
    ] })
    const login = await request("/auth/login", "POST", { email: legacy, password })
    assert.equal(login.status, 200)
    assert.equal(login.body.user.name, "Legacy")

    const duplicate = await register(legacy)
    assert.equal(duplicate.status, 400)
    assert.ok(duplicate.body.fieldErrors.email.length)

    const paddedStaff = await request("/auth/login", "POST", { email: ` ${reserved} `, password })
    assert.equal(paddedStaff.status, 200)
    assert.equal(paddedStaff.body.user.isAdmin, false)
    const restored = await request("/auth/me", "GET", undefined, paddedStaff.body.token)
    assert.equal(restored.status, 200)
    assert.equal(restored.body.user.isAdmin, false)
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
    assert.equal((await request(workPath, "PATCH", { isDefault: false }, token)).status, 200)
    assert.ok((await request("/addresses", "GET", undefined, token)).body.addresses.every(
        (address: { isDefault: boolean }) => !address.isDefault,
    ))
    assert.equal((await request(workPath, "PATCH", { isDefault: true }, token)).status, 200)
    assert.equal((await request(workPath, "DELETE", undefined, token)).status, 204)
    assert.deepEqual((await request("/addresses", "GET", undefined, token)).body.addresses, [updatedHome])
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
