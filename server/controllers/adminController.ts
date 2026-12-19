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
import { ORDER_DETAIL_INCLUDE, serializeOrderDetail } from "../services/checkoutService.js";

export const LOW_STOCK_PORTION_THRESHOLD = 5;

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

export function summarizeStockWarnings(products: ProductStockSnapshot[]): {
  outOfStockCount: number;
  lowStockCount: number;
} {
  let outOfStockCount = 0;
  let lowStockCount = 0;

  for (const product of products) {
    const availablePortions = computeAvailablePortions(product);
    if (availablePortions === 0) {
      outOfStockCount += 1;
    } else if (availablePortions >= 1 && availablePortions <= LOW_STOCK_PORTION_THRESHOLD) {
      lowStockCount += 1;
    }
  }

  return { outOfStockCount, lowStockCount };
}

const adminOrdersQuerySchema = z.object({
  fulfillmentStatus: z.enum(FulfillmentStatus).optional(),
  paymentStatus: z.enum(PaymentStatus).optional(),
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
        where: {
          OR: [
            { fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW },
            {
              paymentStatus: PaymentStatus.PAID,
              fulfillmentStatus: FulfillmentStatus.CANCELLED,
            },
          ],
        },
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
  } catch (error) {
    return next(error);
  }
};
