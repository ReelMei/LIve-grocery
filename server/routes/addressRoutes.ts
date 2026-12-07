import { Router, type Request, type Response } from "express"
import { z } from "zod"
import { prisma } from "../config/prisma.js"
import { Prisma } from "../generated/prisma/client.js"
import auth from "../middleware/auth.js"
import { invalidFields } from "../middleware/validation.js"

const addressRouter = Router()
addressRouter.use(auth)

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

const requiredText = z.string().trim().min(1)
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

const mutateAddresses = (operation: (
    req: Request,
    res: Response,
    tx: Prisma.TransactionClient,
    userId: string,
) => Promise<() => Response>) =>
    async (req: Request, res: Response) => {
        const userId = req.user!.id
        const result = await prisma.$transaction(async (tx) => {
            // Every mutation locks the same owner row before reading or writing addresses.
            const owners = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`
            if (!owners.length) return () => sessionExpired(res)
            return operation(req, res, tx, userId)
        }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
        return result()
    }

addressRouter.post("/", mutateAddresses(async (req, res, tx, userId) => {
    const input = newAddress.safeParse(req.body)
    if (!input.success) return () => invalidFields(res, input.error)

    if (input.data.isDefault) {
        await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } })
    }
    const address = publicAddress.parse(await tx.address.create({
        data: { ...input.data, userId }, select: addressFields,
    }))
    return () => res.status(201).json({ address })
}))

addressRouter.patch("/:id", mutateAddresses(async (req, res, tx, userId) => {
    const input = addressPatch.safeParse(req.body)
    if (!input.success) return () => invalidFields(res, input.error)

    const id = String(req.params.id)
    const address = await tx.address.findUnique({ where: { id, userId }, select: { id: true } })
    if (!address) return () => addressNotFound(res)

    if (input.data.isDefault) {
        await tx.address.updateMany({
            where: { userId, isDefault: true, id: { not: id } },
            data: { isDefault: false },
        })
    }
    const updated = publicAddress.parse(await tx.address.update({
        where: { id, userId }, data: input.data, select: addressFields,
    }))
    return () => res.json({ address: updated })
}))

addressRouter.delete("/:id", mutateAddresses(async (req, res, tx, userId) => {
    const { count } = await tx.address.deleteMany({ where: { id: String(req.params.id), userId } })
    return () => count ? res.sendStatus(204) : addressNotFound(res)
}))

export default addressRouter
