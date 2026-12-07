import bcrypt from "bcrypt"
import { Router, type Response } from "express"
import { z } from "zod"
import { normalizeEmail } from "../config/adminEmails.js"
import { prisma } from "../config/prisma.js"
import { Prisma } from "../generated/prisma/client.js"
import admin from "../middleware/admin.js"
import auth from "../middleware/auth.js"
import { invalidFields } from "../middleware/validation.js"

const courierRouter = Router()
courierRouter.use(auth, admin)

const courierFields = {
    id: true, name: true, email: true, phone: true, avatar: true, vehicleType: true,
    isActive: true, createdAt: true, updatedAt: true,
} satisfies Prisma.DeliveryPartnerSelect

const publicCourier = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    phone: z.string(),
    avatar: z.string().nullable(),
    vehicleType: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

const requiredText = z.string().trim().min(1).max(120).refine(
    (value) => !value.includes(String.fromCharCode(0)), "Remove the null character",
)
const createCourier = z.strictObject({
    name: requiredText,
    email: z.string().transform(normalizeEmail).pipe(z.email().max(254)),
    password: z.string().min(6).refine(
        (value) => Buffer.byteLength(value, "utf8") <= 72, "Password must be at most 72 bytes",
    ),
    phone: requiredText.max(40),
    vehicleType: z.enum(["bike", "scooter", "car"]).optional(),
})
const updateCourier = z.strictObject({ isActive: z.boolean() })

const notFound = (res: Response) => res.status(404).json({ message: "Courier not found" })

function handleWriteError(res: Response, error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2025") return notFound(res)
        if (error.code === "P2002") {
            return res.status(409).json({
                message: "Courier email already exists",
                fieldErrors: { email: ["A courier already uses this email address."] },
            })
        }
    }
    throw error
}

courierRouter.get("/", async (_req, res) => {
    const couriers = await prisma.deliveryPartner.findMany({
        select: courierFields,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    })
    return res.json({ couriers: z.array(publicCourier).parse(couriers) })
})

courierRouter.post("/", async (req, res) => {
    const input = createCourier.safeParse(req.body)
    if (!input.success) return invalidFields(res, input.error)
    const { password, ...profile } = input.data
    try {
        const courier = await prisma.deliveryPartner.create({
            data: { ...profile, password: await bcrypt.hash(password, 10) },
            select: courierFields,
        })
        return res.status(201).json({ courier: publicCourier.parse(courier) })
    } catch (error) {
        return handleWriteError(res, error)
    }
})

courierRouter.patch("/:id", async (req, res) => {
    const id = z.string().min(1).refine((value) => !value.includes(String.fromCharCode(0))).safeParse(req.params.id)
    if (!id.success) return notFound(res)
    const input = updateCourier.safeParse(req.body)
    if (!input.success) return invalidFields(res, input.error)
    const { isActive } = input.data
    try {
        const courier = await prisma.deliveryPartner.update({
            where: { id: id.data },
            data: {
                isActive,
                ...(!isActive && { sessionVersion: { increment: 1 } }),
            },
            select: courierFields,
        })
        return res.json({ courier: publicCourier.parse(courier) })
    } catch (error) {
        return handleWriteError(res, error)
    }
})

export default courierRouter
