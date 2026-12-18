import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { invalidFields } from "../middleware/validation.js";
import {
  acceptAssignedOrder,
  advanceCourierOrderStatus,
  DispatchError,
  listCourierOrders,
  verifyDeliveryOtp,
} from "../services/dispatchService.js";

const updateStatusSchema = z.strictObject({
  fulfillmentStatus: z.enum(["PACKED", "OUT_FOR_DELIVERY"]),
});

const verifyOtpSchema = z.strictObject({
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Provide a valid 6-digit delivery OTP."),
});

function handleDispatchError(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof DispatchError) {
    return res.status(error.status).json({
      message: error.message,
      ...(error.extra ?? {}),
    });
  }
  return next(error);
}

// GET /api/courier/orders
export const getCourierOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const orders = await listCourierOrders(req.courier!.id);
    return res.json({ orders });
  } catch (error) {
    return handleDispatchError(error, res, next);
  }
};

// POST /api/courier/orders/:id/accept
export const acceptCourierOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const order = await acceptAssignedOrder({
      orderId: req.params.id as string,
      courierId: req.courier!.id,
    });
    return res.json({ order });
  } catch (error) {
    return handleDispatchError(error, res, next);
  }
};

// PATCH /api/courier/orders/:id/status
export const updateCourierOrderStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const parsed = updateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const order = await advanceCourierOrderStatus({
      orderId: req.params.id as string,
      courierId: req.courier!.id,
      nextStatus: parsed.data.fulfillmentStatus,
    });
    return res.json({ order });
  } catch (error) {
    return handleDispatchError(error, res, next);
  }
};

// POST /api/courier/orders/:id/verify-otp
export const verifyCourierOrderOtp = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const order = await verifyDeliveryOtp({
      orderId: req.params.id as string,
      courierId: req.courier!.id,
      otp: parsed.data.otp,
    });
    return res.json({ order });
  } catch (error) {
    return handleDispatchError(error, res, next);
  }
};
