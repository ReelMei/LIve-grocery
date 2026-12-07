import type { Request, Response } from "express"
import bcrypt from "bcrypt"
import jwt from "jsonwebtoken"
import { z } from "zod"
import { isAdminEmail, normalizeEmail } from "../config/adminEmails.js"
import { prisma } from "../config/prisma.js"
import { Prisma } from "../generated/prisma/client.js"
import { invalidFields } from "../middleware/validation.js"

const sessionUserFields = {
    id: true, name: true, email: true, phone: true, avatar: true, createdAt: true, updatedAt: true,
} satisfies Prisma.UserSelect

type SessionUser = Prisma.UserGetPayload<{ select: typeof sessionUserFields }>

const publicUserSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    avatar: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
    isAdmin: z.boolean(),
})

const publicUser = (user: SessionUser) => publicUserSchema.parse({
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    avatar: user.avatar,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    isAdmin: isAdminEmail(user.email),
})

const emailSchema = z.email()
const credentials = z.object({
    email: z.string().refine((email) => emailSchema.safeParse(normalizeEmail(email)).success, "Invalid email address"),
    password: z.string().min(1),
})
const loginInput = credentials.extend({ role: z.literal("courier").optional() })

const courierSessionFields = { id: true, name: true, email: true } satisfies Prisma.DeliveryPartnerSelect
const publicCourier = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    role: z.literal("courier"),
    isAdmin: z.literal(false),
})

const registration = credentials.extend({
    name: z.string().trim().min(1),
    password: credentials.shape.password.refine(
        (password) => Buffer.byteLength(password, "utf8") <= 72,
        "Password must be at most 72 bytes",
    ),
})

const generateToken = (id: string) => jwt.sign({ id }, process.env.JWT_SECRET as string, { expiresIn: "60d" })

const emailUnavailable = (res: Response) =>
    res.status(400).json({
        message: "Email unavailable",
        fieldErrors: { email: ["This email cannot be used to register."] },
    })

export const register = async (req: Request, res: Response) => {
    const input = registration.safeParse(req.body)
    if (!input.success) return invalidFields(res, input.error)

    const { name, password } = input.data
    const email = normalizeEmail(input.data.email)
    if (isAdminEmail(email)) return emailUnavailable(res)

    try {
        const user = await prisma.user.create({
            data: { name, email, password: await bcrypt.hash(password, 10) },
            select: sessionUserFields,
        })
        return res.status(201).json({ user: publicUser(user), token: generateToken(user.id) })
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            return emailUnavailable(res)
        }
        throw error
    }
}

export const login = async (req: Request, res: Response) => {
    const input = loginInput.safeParse(req.body)
    if (!input.success) return invalidFields(res, input.error)

    const email = normalizeEmail(input.data.email)
    const invalidLogin = () => res.status(401).json({ message: "Invalid email or password" })
    if (input.data.role === "courier") {
        const courier = await prisma.deliveryPartner.findUnique({
            where: { email },
            select: { ...courierSessionFields, password: true, isActive: true, sessionVersion: true },
        })
        if (!courier?.isActive || Buffer.byteLength(input.data.password, "utf8") > 72 ||
            !await bcrypt.compare(input.data.password, courier.password)) {
            return invalidLogin()
        }
        const token = jwt.sign(
            { id: courier.id, role: "courier", version: courier.sessionVersion },
            process.env.JWT_SECRET as string,
            { expiresIn: "60d" },
        )
        return res.json({ user: publicCourier.parse({ ...courier, role: "courier", isAdmin: false }), token })
    }

    const user = await prisma.user.findUnique({
        where: { email },
        select: { ...sessionUserFields, password: true },
    })
    if (!user || !await bcrypt.compare(input.data.password, user.password)) {
        return invalidLogin()
    }
    return res.json({ user: publicUser(user), token: generateToken(user.id) })
}

export const me = async (req: Request, res: Response) => {
    if (req.courierSession) {
        const { id, version } = req.courierSession
        const courier = await prisma.deliveryPartner.findUnique({
            where: { id, isActive: true, sessionVersion: version },
            select: courierSessionFields,
        })
        if (!courier) return res.status(401).json({ message: "Session expired" })
        return res.json({ user: publicCourier.parse({ ...courier, role: "courier", isAdmin: false }) })
    }
    const user = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: sessionUserFields,
    })
    if (!user) return res.status(401).json({ message: "Session expired" })
    return res.json({ user: publicUser(user) })
}
