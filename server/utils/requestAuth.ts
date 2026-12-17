import type { Request } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { isAdminEmail } from "../config/adminEmails.js";

export async function isRequestAdmin(req: Request): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }

  try {
    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET as string);
    if (
      typeof decoded === "string" ||
      typeof decoded.id !== "string" ||
      !decoded.id ||
      decoded.role !== undefined
    ) {
      return false;
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { email: true },
    });

    return Boolean(user && isAdminEmail(user.email));
  } catch {
    return false;
  }
}
