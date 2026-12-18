import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { isAdminEmail } from "../config/adminEmails.js";

const authenticate = (allowCourier: boolean) => (req: Request, res: Response, next: NextFunction) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                message: "No token provided, authorization disallowed",
            });
        }

        const token = authHeader.split(" ")[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET as string)
        if (typeof decoded === "string" || typeof decoded.id !== "string" || !decoded.id) {
            return res.status(401).json({message: "Unverified Token"})
        }

        if (decoded.role === "courier" && Number.isInteger(decoded.version) && decoded.version >= 0) {
            if (!allowCourier) return res.status(403).json({ message: "User account access is required" })
            req.courierSession = { id: decoded.id, version: decoded.version }
        } else if (decoded.role === undefined) {
            req.user = { id: decoded.id }
        } else {
            return res.status(401).json({ message: "Unverified Token" })
        }
    } catch (error) {
        return res.status(401).json({message: "Unverified Token"})
    }
    next();
};

export const sessionAuth = authenticate(true)

export const customer = async (req: Request, res: Response, next: NextFunction) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { email: true } })
    if (!user) return res.status(401).json({ message: "Session expired" })
    if (isAdminEmail(user.email)) return res.status(403).json({ message: "Customer access is required" })
    next()
}

export const courier = async (req: Request, res: Response, next: NextFunction) => {
    if (!req.courierSession) {
        return res.status(403).json({ message: "Courier access is required" })
    }
    const partner = await prisma.deliveryPartner.findUnique({
        where: { id: req.courierSession.id },
        select: { id: true, name: true, email: true, isActive: true, sessionVersion: true },
    })
    if (!partner || !partner.isActive || partner.sessionVersion !== req.courierSession.version) {
        return res.status(401).json({ message: "Session expired" })
    }
    req.courier = { id: partner.id, name: partner.name, email: partner.email }
    next()
}

export default authenticate(false);
