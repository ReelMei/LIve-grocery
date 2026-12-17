import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { isAdminEmail } from "../config/adminEmails.js";
import { prisma } from "../config/prisma.js";
import { FulfillmentStatus, PaymentStatus, Prisma } from "../generated/prisma/client.js";
import {
  CheckoutError,
  createOrderPaymentAttempt,
  serializeOrderDetail,
  serializeOrderSummary,
  type StatusHistoryEntry,
} from "../services/checkoutService.js";

const paymentStatusQuerySchema = z.enum(PaymentStatus);
const fulfillmentStatusQuerySchema = z.enum(FulfillmentStatus);

// Retired legacy endpoint
// POST /api/orders
export const createOrder = async (_req: Request, res: Response) => {
  return res.status(410).json({
    message: "POST /api/orders has been retired. Use POST /api/checkout instead.",
  });
};

// Retry payment on an existing unpaid order
// POST /api/orders/:id/payment-attempts
export const createPaymentAttempt = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const keyResult = z.uuid().safeParse(req.get("Idempotency-Key"));
    if (!keyResult.success) {
      return res.status(400).json({
        message: "A valid UUID Idempotency-Key header is required.",
        fieldErrors: {
          "Idempotency-Key": ["Provide a valid UUID Idempotency-Key header."],
        },
      });
    }

    const result = await createOrderPaymentAttempt({
      userId: req.user!.id,
      orderId: req.params.id as string,
      idempotencyKey: keyResult.data,
      rawBody: req.body,
    });

    return res.status(result.statusCode).json({
      order: result.order,
      paymentAttempt: result.paymentAttempt,
    });
  } catch (error) {
    if (error instanceof CheckoutError) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.extra ?? {}),
      });
    }
    return next(error);
  }
};

// Get User's Orders
// GET /api/orders
export const getUserOrders = async (req: Request, res: Response) => {
  const where: Prisma.OrderWhereInput = {
    userId: req.user!.id,
  };

  if (typeof req.query.paymentStatus === "string" && req.query.paymentStatus !== "all") {
    const parsed = paymentStatusQuerySchema.safeParse(req.query.paymentStatus);
    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid paymentStatus filter.",
        fieldErrors: { paymentStatus: ["Provide a valid paymentStatus."] },
      });
    }
    where.paymentStatus = parsed.data;
  }

  if (typeof req.query.fulfillmentStatus === "string" && req.query.fulfillmentStatus !== "all") {
    const parsed = fulfillmentStatusQuerySchema.safeParse(req.query.fulfillmentStatus);
    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid fulfillmentStatus filter.",
        fieldErrors: { fulfillmentStatus: ["Provide a valid fulfillmentStatus."] },
      });
    }
    where.fulfillmentStatus = parsed.data;
  }

  const orders = await prisma.order.findMany({
    where,
    include: {
      items: true,
      paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
  });

  return res.json({ orders: orders.map(serializeOrderSummary) });
};

async function orderScope(req: Request) {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { email: true } });
  if (!user) return null;
  const id = req.params.id as string;
  return isAdminEmail(user.email) ? { id } : { id, userId: req.user!.id };
}

// GET single order
// GET /api/orders/:id
export const getOrder = async (req: Request, res: Response) => {
  const where = await orderScope(req);
  if (!where) return res.status(401).json({ message: "Session expired" });

  const order = await prisma.order.findFirst({
    where,
    include: {
      items: true,
      paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
      deliveryPartner: { select: { name: true, phone: true, avatar: true, vehicleType: true } },
    },
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  return res.json({ order: serializeOrderDetail(order) });
};

// Update {Admin} order fulfillment status
// PUT /api/orders/:id/status
export const updateOrderStatus = async (req: Request, res: Response) => {
  const rawStatus = req.body?.fulfillmentStatus ?? req.body?.status;
  const parsedStatus = fulfillmentStatusQuerySchema.safeParse(rawStatus);
  if (!parsedStatus.success) {
    return res.status(400).json({
      message: "Invalid fulfillmentStatus.",
      fieldErrors: { fulfillmentStatus: ["Provide a valid fulfillment status."] },
    });
  }

  const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  const order = await prisma.order.findUnique({
    where: { id: req.params.id as string },
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  const history = Array.isArray(order.statusHistory)
    ? [...(order.statusHistory as unknown as StatusHistoryEntry[])]
    : [];
  history.push({
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: parsedStatus.data,
    note: note || `Fulfillment updated to ${parsedStatus.data}`,
    timestamp: new Date().toISOString(),
  });

  const updated = await prisma.order.update({
    where: { id: req.params.id as string },
    data: {
      fulfillmentStatus: parsedStatus.data,
      statusHistory: history as unknown as Prisma.InputJsonValue,
    },
    include: {
      items: true,
      paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
      deliveryPartner: { select: { name: true, phone: true, avatar: true, vehicleType: true } },
    },
  });

  return res.json({ order: serializeOrderDetail(updated) });
};

// Get All {Admin} orders
// GET /api/orders/all
export const getAllOrders = async (req: Request, res: Response) => {
  const where: Prisma.OrderWhereInput = {};
  if (typeof req.query.fulfillmentStatus === "string" && req.query.fulfillmentStatus !== "all") {
    const parsed = fulfillmentStatusQuerySchema.safeParse(req.query.fulfillmentStatus);
    if (parsed.success) {
      where.fulfillmentStatus = parsed.data;
    }
  }

  const orders = await prisma.order.findMany({
    where,
    include: {
      items: true,
      paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
      user: { select: { name: true, email: true } },
      deliveryPartner: { select: { name: true, phone: true, email: true, avatar: true, vehicleType: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return res.json({
    orders: orders.map((order) => ({
      ...serializeOrderDetail(order),
      user: order.user,
    })),
  });
};

// Get order location
// GET /api/orders/:id/location
export const getOrderLocation = async (req: Request, res: Response) => {
  const where = await orderScope(req);
  if (!where) return res.status(401).json({ message: "Session expired" });

  const order = await prisma.order.findFirst({
    where,
    select: { liveLocation: true, fulfillmentStatus: true },
  });

  if (!order) return res.status(404).json({ message: "Order not found" });
  return res.json({
    liveLocation: order.liveLocation,
    status: order.fulfillmentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
  });
};
