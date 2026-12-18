import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { isAdminEmail } from "../config/adminEmails.js";
import { prisma } from "../config/prisma.js";
import { FulfillmentStatus, PaymentStatus, Prisma } from "../generated/prisma/client.js";
import {
  CheckoutError,
  createOrderPaymentAttempt,
  ORDER_DETAIL_INCLUDE,
  serializeOrderDetail,
  serializeOrderSummary,
} from "../services/checkoutService.js";
import {
  assignOrderToCourier,
  cancelCustomerOrder,
  DispatchError,
  guardAdminStatusUpdate,
  reassignOrderToCourier,
} from "../services/dispatchService.js";
import { invalidFields } from "../middleware/validation.js";

const paymentStatusQuerySchema = z.enum(PaymentStatus);
const fulfillmentStatusQuerySchema = z.enum(FulfillmentStatus);
const assignOrderBodySchema = z.strictObject({
  courierId: z.string().trim().min(1, "Select a delivery partner."),
});
const reassignOrderBodySchema = z.strictObject({
  courierId: z.string().trim().min(1, "Select a delivery partner."),
  reason: z.string().trim().max(500, "Reason must be 500 characters or fewer.").optional(),
});
const cancelOrderBodySchema = z.strictObject({
  reason: z.string().trim().max(500, "Reason must be 500 characters or fewer.").optional(),
});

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
  const isAdmin = isAdminEmail(user.email);
  return {
    isAdmin,
    where: isAdmin ? { id } : { id, userId: req.user!.id },
  };
}

// GET single order
// GET /api/orders/:id
export const getOrder = async (req: Request, res: Response) => {
  const scope = await orderScope(req);
  if (!scope) return res.status(401).json({ message: "Session expired" });

  const order = await prisma.order.findFirst({
    where: scope.where,
    include: ORDER_DETAIL_INCLUDE,
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  const includeOtp = !scope.isAdmin && order.userId === req.user!.id;
  return res.json({ order: serializeOrderDetail(order, { includeOtp }) });
};

// Assign {Admin} order to an active courier
// POST /api/orders/:id/assign
export const assignOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const parsed = assignOrderBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const order = await assignOrderToCourier({
      orderId: req.params.id as string,
      courierId: parsed.data.courierId,
      adminUserId: req.user!.id,
    });
    return res.json({ order });
  } catch (error) {
    if (error instanceof DispatchError) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.extra ?? {}),
      });
    }
    return next(error);
  }
};

// Reassign {Admin} unaccepted order to another active courier
// POST /api/orders/:id/reassign
export const reassignOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const parsed = reassignOrderBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const order = await reassignOrderToCourier({
      orderId: req.params.id as string,
      courierId: parsed.data.courierId,
      adminUserId: req.user!.id,
      reason: parsed.data.reason,
    });
    return res.json({ order });
  } catch (error) {
    if (error instanceof DispatchError) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.extra ?? {}),
      });
    }
    return next(error);
  }
};

// Cancel {Customer} own order before OUT_FOR_DELIVERY
// POST /api/orders/:id/cancel
export const cancelOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const parsed = cancelOrderBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const order = await cancelCustomerOrder({
      orderId: req.params.id as string,
      userId: req.user!.id,
      reason: parsed.data.reason,
    });
    return res.json({ order });
  } catch (error) {
    if (error instanceof DispatchError) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.extra ?? {}),
      });
    }
    return next(error);
  }
};

// Update {Admin} order fulfillment status
// PUT /api/orders/:id/status
export const updateOrderStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const rawStatus = req.body?.fulfillmentStatus ?? req.body?.status;
  const parsedStatus = fulfillmentStatusQuerySchema.safeParse(rawStatus);
  if (!parsedStatus.success) {
    return res.status(400).json({
      message: "Invalid fulfillmentStatus.",
      fieldErrors: { fulfillmentStatus: ["Provide a valid fulfillment status."] },
    });
  }

  const note = typeof req.body?.note === "string" ? req.body.note.trim() : undefined;

  try {
    const order = await guardAdminStatusUpdate({
      orderId: req.params.id as string,
      targetStatus: parsedStatus.data,
      note,
      adminUserId: req.user!.id,
    });
    return res.json({ order });
  } catch (error) {
    if (error instanceof DispatchError) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.extra ?? {}),
      });
    }
    return next(error);
  }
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
      ...ORDER_DETAIL_INCLUDE,
      user: { select: { name: true, email: true, phone: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return res.json({
    orders: orders.map((order) => ({
      ...serializeOrderDetail(order, { includeOtp: false }),
      user: order.user,
    })),
  });
};

// Get order location
// GET /api/orders/:id/location
export const getOrderLocation = async (req: Request, res: Response) => {
  const scope = await orderScope(req);
  if (!scope) return res.status(401).json({ message: "Session expired" });

  const order = await prisma.order.findFirst({
    where: scope.where,
    select: { liveLocation: true, fulfillmentStatus: true },
  });

  if (!order) return res.status(404).json({ message: "Order not found" });
  return res.json({
    liveLocation: order.liveLocation,
    status: order.fulfillmentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
  });
};
