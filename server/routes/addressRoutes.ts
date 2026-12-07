import { Router, type Request, type Response } from "express"
import { createHash } from "node:crypto"
import { z } from "zod"
import { prisma } from "../config/prisma.js"
import { Prisma } from "../generated/prisma/client.js"
import auth, { customer } from "../middleware/auth.js"
import { invalidFields } from "../middleware/validation.js"

const addressRouter = Router()
addressRouter.use(auth, customer)

const addressFields = {
    id: true, label: true, address: true, city: true, state: true, zip: true, isDefault: true,
    lat: true, lng: true,
} satisfies Prisma.AddressSelect

const publicAddress = z.object({
    id: z.string(),
    label: z.string(),
    address: z.string(),
    city: z.string(),
    state: z.string(),
    zip: z.string(),
    isDefault: z.boolean(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
})

const requiredText = z.string().trim().min(1).refine(
    (value) => !value.includes(String.fromCharCode(0)), "Remove the null character",
)
const newAddress = z.strictObject({
    label: requiredText,
    address: requiredText,
    city: requiredText,
    state: requiredText,
    zip: requiredText,
    isDefault: z.boolean().optional(),
})
const addressPatch = newAddress.partial().refine(
    (patch) => Object.keys(patch).length > 0,
    "Provide at least one address field to update",
)

const sessionExpired = (res: Response) => res.status(401).json({ message: "Session expired" })
const addressNotFound = (res: Response) => res.status(404).json({ message: "Address not found" })

addressRouter.get("/", async (req, res) => {
    const user = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: {
            addresses: {
                select: addressFields,
                orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }, { id: "asc" }],
            },
        },
    })
    if (!user) return sessionExpired(res)
    return res.json({ addresses: z.array(publicAddress).parse(user.addresses) })
})

const mutateAddresses = <T>(schema: z.ZodType<T>, operation: (
    req: Request,
    res: Response,
    tx: Prisma.TransactionClient,
    userId: string,
    input: T,
) => Promise<() => Response>) =>
    async (req: Request, res: Response) => {
        const input = schema.safeParse(req.body)
        if (!input.success) return invalidFields(res, input.error)
        const userId = req.user!.id
        const result = await prisma.$transaction(async (tx) => {
            // Every mutation locks the same owner row before reading or writing addresses.
            const owners = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`
            if (!owners.length) return () => sessionExpired(res)
            return operation(req, res, tx, userId, input.data)
        }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
        return result()
    }

addressRouter.post("/", (req, res, next) => {
    const key = z.uuid().optional().safeParse(req.get("Idempotency-Key"))
    if (!key.success) return invalidFields(res, key.error)
    return mutateAddresses(newAddress, async (_req, res, tx, userId, input) => {
        const fingerprint = createHash("sha256")
            .update(JSON.stringify({ ...input, isDefault: input.isDefault ?? false }))
            .digest("hex")
        const previous = key.data && await tx.addressCreation.findUnique({
            where: { userId_key: { userId, key: key.data } },
        })
        if (previous) {
            if (previous.fingerprint !== fingerprint) {
                return () => res.status(409).json({ message: "This request key was already used with different address details." })
            }
            const address = previous.addressId && await tx.address.findUnique({
                where: { id: previous.addressId, userId }, select: addressFields,
            })
            if (!address) return () => res.status(410).json({ message: "The original address was deleted." })
            return () => res.status(201).json({ address: publicAddress.parse(address) })
        }

        if (input.isDefault) {
            await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } })
        }
        const address = publicAddress.parse(await tx.address.create({
            data: { ...input, userId }, select: addressFields,
        }))
        if (key.data) {
            await tx.addressCreation.create({ data: { userId, key: key.data, fingerprint, addressId: address.id } })
        }
        return () => res.status(201).json({ address })
    })(req, res).catch(next)
})

addressRouter.patch("/:id", mutateAddresses(addressPatch, async (req, res, tx, userId, input) => {
    const id = String(req.params.id)
    const address = await tx.address.findUnique({ where: { id, userId }, select: { id: true } })
    if (!address) return () => addressNotFound(res)

    if (input.isDefault) {
        await tx.address.updateMany({
            where: { userId, isDefault: true, id: { not: id } },
            data: { isDefault: false },
        })
    }
    const updated = publicAddress.parse(await tx.address.update({
        where: { id, userId }, data: input, select: addressFields,
    }))
    return () => res.json({ address: updated })
}))

addressRouter.delete("/:id", mutateAddresses(z.unknown(), async (req, res, tx, userId) => {
    const { count } = await tx.address.deleteMany({ where: { id: String(req.params.id), userId } })
    return () => count ? res.sendStatus(204) : addressNotFound(res)
}))

export default addressRouter
