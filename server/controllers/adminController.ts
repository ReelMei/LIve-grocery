import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import {
  FulfillmentStatus,
  InventoryMode,
  PaymentStatus,
  Prisma,
} from "../generated/prisma/client.js";
import { invalidFields } from "../middleware/validation.js";
import {
  ORDER_DETAIL_INCLUDE,
  serializeOrderDetail,
  serializePaymentAttempt,
} from "../services/checkoutService.js";

export const LOW_STOCK_PORTION_THRESHOLD = 5;

export const PAYMENT_EXCEPTION_ORDER_WHERE: Prisma.OrderWhereInput = {
  OR: [
    { fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW },
    {
      paymentStatus: PaymentStatus.PAID,
      fulfillmentStatus: FulfillmentStatus.CANCELLED,
    },
  ],
};

export function derivePaymentExceptionCategory(order: {
  fulfillmentStatus: FulfillmentStatus;
  paymentStatus: PaymentStatus;
  adminReviewReason: string | null;
}): string {
  const reason = order.adminReviewReason?.trim();
  if (order.fulfillmentStatus === FulfillmentStatus.ADMIN_REVIEW) {
    return reason || "ADMIN_REVIEW_REQUIRED";
  }
  if (
    order.paymentStatus === PaymentStatus.PAID &&
    order.fulfillmentStatus === FulfillmentStatus.CANCELLED
  ) {
    return reason || "PAID_AFTER_CANCELLATION_REFUND_REVIEW";
  }
  return reason || "PAYMENT_EXCEPTION";
}

export interface ProductStockSnapshot {
  inventoryMode: InventoryMode;
  basePortionSize: number;
  inventoryBalance: {
    onHand: number;
    reserved: number;
  } | null;
}

export function computeAvailablePortions(product: ProductStockSnapshot): number {
  const onHand = product.inventoryBalance?.onHand ?? 0;
  const reserved = product.inventoryBalance?.reserved ?? 0;
  const availableUnits = Math.max(0, onHand - reserved);
  if (product.inventoryMode === InventoryMode.BULK) {
    return Math.floor(availableUnits / Math.max(1, product.basePortionSize));
  }
  return availableUnits;
}

export function classifyStockWarningLevel(
  availablePortions: number,
): "OUT_OF_STOCK" | "LOW_STOCK" | null {
  if (availablePortions === 0) return "OUT_OF_STOCK";
  if (availablePortions >= 1 && availablePortions <= LOW_STOCK_PORTION_THRESHOLD) {
    return "LOW_STOCK";
  }
  return null;
}

export function summarizeStockWarnings(products: ProductStockSnapshot[]): {
  outOfStockCount: number;
  lowStockCount: number;
} {
  let outOfStockCount = 0;
  let lowStockCount = 0;

  for (const product of products) {
    const level = classifyStockWarningLevel(computeAvailablePortions(product));
    if (level === "OUT_OF_STOCK") {
      outOfStockCount += 1;
    } else if (level === "LOW_STOCK") {
      lowStockCount += 1;
    }
  }

  return { outOfStockCount, lowStockCount };
}

export const DEFAULT_ADMIN_ORDERS_LIMIT = 50;
export const MAX_ADMIN_ORDERS_LIMIT = 100;
export const MAX_ADMIN_ORDERS_OFFSET = 2_147_483_647;

const nonNegativeIntQuery = z
  .string()
  .regex(/^\d+$/, "Must be a non-negative integer")
  .transform((value) => Number.parseInt(value, 10));

const adminOrdersQuerySchema = z.strictObject({
  fulfillmentStatus: z.enum(FulfillmentStatus).optional(),
  paymentStatus: z.enum(PaymentStatus).optional(),
  limit: nonNegativeIntQuery
    .pipe(z.number().int().min(1).max(MAX_ADMIN_ORDERS_LIMIT))
    .optional(),
  offset: nonNegativeIntQuery
    .pipe(z.number().int().min(0).max(MAX_ADMIN_ORDERS_OFFSET))
    .optional(),
});

const adminPaymentExceptionsQuerySchema = z.strictObject({
  limit: nonNegativeIntQuery
    .pipe(z.number().int().min(1).max(MAX_ADMIN_ORDERS_LIMIT))
    .optional(),
});

// GET /api/admin/dashboard
export const getAdminDashboard = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [
      totalOrders,
      totalUsers,
      totalProducts,
      activeProducts,
      paymentExceptionCount,
      recentOrdersRaw,
    ] = await Promise.all([
      prisma.order.count(),
      prisma.user.count(),
      prisma.product.count(),
      prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          inventoryMode: true,
          basePortionSize: true,
          inventoryBalance: { select: { onHand: true, reserved: true } },
        },
      }),
      prisma.order.count({
        where: PAYMENT_EXCEPTION_ORDER_WHERE,
      }),
      prisma.order.findMany({
        include: {
          ...ORDER_DETAIL_INCLUDE,
          user: { select: { name: true, email: true, phone: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ]);

    const { outOfStockCount, lowStockCount } = summarizeStockWarnings(activeProducts);

    return res.json({
      stats: {
        totalOrders,
        totalUsers,
        totalProducts,
        outOfStockCount,
        lowStockCount,
        paymentExceptionCount,
      },
      recentOrders: recentOrdersRaw.map((order) => ({
        ...serializeOrderDetail(order, { includeOtp: false }),
        user: order.user,
      })),
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/orders
export const getAdminOrders = async (req: Request, res: Response, next: NextFunction) => {
  const parsed = adminOrdersQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const where: Prisma.OrderWhereInput = {};
    if (parsed.data.fulfillmentStatus) {
      where.fulfillmentStatus = parsed.data.fulfillmentStatus;
    }
    if (parsed.data.paymentStatus) {
      where.paymentStatus = parsed.data.paymentStatus;
    }

    const limit = parsed.data.limit ?? DEFAULT_ADMIN_ORDERS_LIMIT;
    const offset = parsed.data.offset ?? 0;

    const [total, orders] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        include: {
          ...ORDER_DETAIL_INCLUDE,
          user: { select: { name: true, email: true, phone: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
        skip: offset,
      }),
    ]);

    return res.json({
      orders: orders.map((order) => ({
        ...serializeOrderDetail(order, { includeOtp: false }),
        user: order.user,
      })),
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + orders.length < total,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export interface AdminStockWarningProduct {
  id: string;
  sku: string | null;
  name: string;
  category: string;
  inventoryMode: InventoryMode;
  basePortionSize: number;
  portionUnit: string;
  availableUnits: number;
  availablePortions: number;
  warningLevel: "OUT_OF_STOCK" | "LOW_STOCK";
}

// GET /api/admin/stock-warnings
export const getAdminStockWarnings = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const activeProducts = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true,
        sku: true,
        name: true,
        category: true,
        inventoryMode: true,
        basePortionSize: true,
        portionUnit: true,
        inventoryBalance: { select: { onHand: true, reserved: true } },
      },
    });

    const outOfStock: AdminStockWarningProduct[] = [];
    const lowStock: AdminStockWarningProduct[] = [];

    for (const product of activeProducts) {
      const onHand = product.inventoryBalance?.onHand ?? 0;
      const reserved = product.inventoryBalance?.reserved ?? 0;
      const availableUnits = Math.max(0, onHand - reserved);
      const availablePortions = computeAvailablePortions(product);
      const warningLevel = classifyStockWarningLevel(availablePortions);

      if (warningLevel === "OUT_OF_STOCK") {
        outOfStock.push({
          id: product.id,
          sku: product.sku,
          name: product.name,
          category: product.category,
          inventoryMode: product.inventoryMode,
          basePortionSize: product.basePortionSize,
          portionUnit: product.portionUnit,
          availableUnits,
          availablePortions,
          warningLevel,
        });
      } else if (warningLevel === "LOW_STOCK") {
        lowStock.push({
          id: product.id,
          sku: product.sku,
          name: product.name,
          category: product.category,
          inventoryMode: product.inventoryMode,
          basePortionSize: product.basePortionSize,
          portionUnit: product.portionUnit,
          availableUnits,
          availablePortions,
          warningLevel,
        });
      }
    }

    const sortWarnings = (a: AdminStockWarningProduct, b: AdminStockWarningProduct) =>
      a.availablePortions - b.availablePortions || a.name.localeCompare(b.name);

    outOfStock.sort(sortWarnings);
    lowStock.sort(sortWarnings);

    return res.json({
      outOfStock,
      lowStock,
      outOfStockCount: outOfStock.length,
      lowStockCount: lowStock.length,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/payment-exceptions
export const getAdminPaymentExceptions = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const parsed = adminPaymentExceptionsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return invalidFields(res, parsed.error);
  }

  try {
    const orders = await prisma.order.findMany({
      where: PAYMENT_EXCEPTION_ORDER_WHERE,
      include: {
        ...ORDER_DETAIL_INCLUDE,
        paymentAttempts: { orderBy: { createdAt: "desc" } },
        user: { select: { name: true, email: true, phone: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(parsed.data.limit !== undefined ? { take: parsed.data.limit } : {}),
    });

    return res.json({
      orders: orders.map((order) => {
        const exceptionCategory = derivePaymentExceptionCategory(order);

        return {
          ...serializeOrderDetail(order, { includeOtp: false }),
          user: order.user,
          exceptionCategory,
          exceptionReason: exceptionCategory,
          paymentAttempts: order.paymentAttempts.map((attempt) => ({
            ...serializePaymentAttempt(attempt),
            provider: attempt.provider,
            providerStatus: attempt.providerStatus,
            failureReason: attempt.failureReason,
          })),
        };
      }),
    });
  } catch (error) {
    return next(error);
  }
};
