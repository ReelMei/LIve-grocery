import { randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "../config/prisma.js";
import {
  FulfillmentStatus,
  PaymentAttemptStatus,
  PaymentStatus,
  Prisma,
} from "../generated/prisma/client.js";
import {
  ORDER_DETAIL_INCLUDE,
  serializeOrderDetail,
  type OrderDetailDTO,
  type StatusHistoryEntry,
} from "./checkoutService.js";
import { releaseActiveReservationsInTx } from "./reservationRecoveryService.js";

const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 15 * 60 * 1000;
const CUSTOMER_CANCELLABLE_STATUSES = new Set<FulfillmentStatus>([
  FulfillmentStatus.AWAITING_PAYMENT,
  FulfillmentStatus.CONFIRMED,
  FulfillmentStatus.ADMIN_REVIEW,
  FulfillmentStatus.ASSIGNED,
  FulfillmentStatus.PACKED,
]);

function generateDeliveryOtp(previousOtp?: string | null): string {
  let otp = randomInt(100000, 1000000).toString();
  while (previousOtp && otp === previousOtp) {
    otp = randomInt(100000, 1000000).toString();
  }
  return otp;
}

export class DispatchError extends Error {
  readonly status: number;
  readonly extra?: Record<string, unknown>;

  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.name = "DispatchError";
    this.status = status;
    this.extra = extra;
  }
}

export interface AdminOrderDTO extends OrderDetailDTO {
  user: {
    name: string;
    email: string;
    phone?: string | null;
  };
}

export interface CourierOrderDTO extends OrderDetailDTO {
  customer: {
    name: string;
    phone: string;
  };
}

const ADMIN_ORDER_INCLUDE = {
  ...ORDER_DETAIL_INCLUDE,
  user: { select: { name: true, email: true, phone: true } },
} as const satisfies Prisma.OrderInclude;

const COURIER_ORDER_INCLUDE = {
  ...ORDER_DETAIL_INCLUDE,
  user: { select: { name: true, phone: true } },
} as const satisfies Prisma.OrderInclude;

function appendHistory(
  current: Prisma.JsonValue,
  entry: StatusHistoryEntry,
): Prisma.InputJsonValue {
  const arr = Array.isArray(current)
    ? [...(current as unknown as StatusHistoryEntry[])]
    : [];
  arr.push(entry);
  return arr as unknown as Prisma.InputJsonValue;
}

async function lockOrderRow(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE
  `;
  if (locked.length === 0) {
    throw new DispatchError(404, "Order not found");
  }
}

function serializeAdminOrder(
  order: Prisma.OrderGetPayload<{ include: typeof ADMIN_ORDER_INCLUDE }>,
): AdminOrderDTO {
  return {
    ...serializeOrderDetail(order, { includeOtp: false }),
    user: order.user,
  };
}

function serializeCourierOrder(
  order: Prisma.OrderGetPayload<{ include: typeof COURIER_ORDER_INCLUDE }>,
): CourierOrderDTO {
  return {
    ...serializeOrderDetail(order, { includeOtp: false }),
    customer: {
      name: order.user.name,
      phone: order.user.phone ?? "",
    },
  };
}

export async function assignOrderToCourier(params: {
  orderId: string;
  courierId: string;
  adminUserId: string;
}): Promise<AdminOrderDTO> {
  const { orderId, courierId, adminUserId } = params;

  return prisma.$transaction(
    async (tx) => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new DispatchError(404, "Order not found");
      }

      if (order.paymentStatus !== PaymentStatus.PAID) {
        throw new DispatchError(409, "Only paid orders can be assigned to a courier.");
      }

      if (order.deliveryPartnerId !== null || order.fulfillmentStatus === FulfillmentStatus.ASSIGNED) {
        throw new DispatchError(409, "Order is already assigned to a courier.");
      }

      if (order.fulfillmentStatus !== FulfillmentStatus.CONFIRMED) {
        throw new DispatchError(
          409,
          `Order in ${order.fulfillmentStatus} status cannot be assigned to a courier.`,
        );
      }

      const lockedCouriers = await tx.$queryRaw<
        { id: string; name: string; isActive: boolean }[]
      >`
        SELECT "id", "name", "isActive"
        FROM "DeliveryPartner"
        WHERE "id" = ${courierId}
        FOR SHARE
      `;
      const courier = lockedCouriers[0] ?? null;

      if (!courier) {
        throw new DispatchError(400, "Selected courier was not found.");
      }

      if (!courier.isActive) {
        throw new DispatchError(409, "Selected courier is inactive and cannot be assigned.");
      }

      const now = new Date();
      const deliveryOtp = randomInt(100000, 1000000).toString();
      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: FulfillmentStatus.ASSIGNED,
        note: `Assigned to courier ${courier.name}.`,
        timestamp: now.toISOString(),
        actor: { role: "admin", id: adminUserId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          deliveryPartnerId: courier.id,
          fulfillmentStatus: FulfillmentStatus.ASSIGNED,
          deliveryOtp,
          assignedAt: now,
          courierAcceptedAt: null,
          deliveredAt: null,
          otpFailedAttempts: 0,
          otpLockedUntil: null,
          statusHistory: nextHistory,
        },
        include: ADMIN_ORDER_INCLUDE,
      });

      return serializeAdminOrder(updated);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function reassignOrderToCourier(params: {
  orderId: string;
  courierId: string;
  adminUserId: string;
  reason?: string;
}): Promise<AdminOrderDTO> {
  const { orderId, courierId, adminUserId, reason } = params;

  return prisma.$transaction(
    async (tx) => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new DispatchError(404, "Order not found");
      }

      if (order.fulfillmentStatus !== FulfillmentStatus.ASSIGNED) {
        throw new DispatchError(
          409,
          `Order in ${order.fulfillmentStatus} status cannot be reassigned.`,
        );
      }

      if (order.deliveryPartnerId === null) {
        throw new DispatchError(409, "Order is not currently assigned to a courier.");
      }

      if (order.courierAcceptedAt !== null) {
        throw new DispatchError(
          409,
          "Order has already been accepted by the courier and cannot be reassigned.",
        );
      }

      const lockedCouriers = await tx.$queryRaw<
        { id: string; name: string; isActive: boolean }[]
      >`
        SELECT "id", "name", "isActive"
        FROM "DeliveryPartner"
        WHERE "id" = ${courierId}
        FOR SHARE
      `;
      const courier = lockedCouriers[0] ?? null;

      if (!courier) {
        throw new DispatchError(400, "Selected courier was not found.");
      }

      if (!courier.isActive) {
        throw new DispatchError(409, "Selected courier is inactive and cannot be assigned.");
      }

      if (order.deliveryPartnerId === courier.id) {
        throw new DispatchError(409, "Order is already assigned to this courier.");
      }

      const now = new Date();
      const nextOtp = generateDeliveryOtp(order.deliveryOtp);
      const trimmedReason = reason?.trim();
      const note = trimmedReason
        ? `Reassigned to courier ${courier.name}. Reason: ${trimmedReason}`
        : `Reassigned to courier ${courier.name}.`;
      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: FulfillmentStatus.ASSIGNED,
        note,
        timestamp: now.toISOString(),
        actor: { role: "admin", id: adminUserId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          deliveryPartnerId: courier.id,
          deliveryOtp: nextOtp,
          assignedAt: now,
          courierAcceptedAt: null,
          otpFailedAttempts: 0,
          otpLockedUntil: null,
          statusHistory: nextHistory,
        },
        include: ADMIN_ORDER_INCLUDE,
      });

      return serializeAdminOrder(updated);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function cancelCustomerOrder(params: {
  orderId: string;
  userId: string;
  reason?: string;
}): Promise<OrderDetailDTO> {
  const { orderId, userId, reason } = params;

  return prisma.$transaction(
    async (tx) => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new DispatchError(404, "Order not found");
      }

      if (order.userId !== userId) {
        throw new DispatchError(403, "You do not have permission to cancel this order.");
      }

      if (!CUSTOMER_CANCELLABLE_STATUSES.has(order.fulfillmentStatus)) {
        if (order.fulfillmentStatus === FulfillmentStatus.CANCELLED) {
          throw new DispatchError(409, "Order is already cancelled.");
        }
        throw new DispatchError(
          409,
          "Orders cannot be cancelled once out for delivery or delivered.",
        );
      }

      const now = new Date();
      if (order.fulfillmentStatus === FulfillmentStatus.AWAITING_PAYMENT) {
        await releaseActiveReservationsInTx(tx, order.id, now);
        await tx.paymentAttempt.updateMany({
          where: {
            orderId: order.id,
            status: { in: [PaymentAttemptStatus.INITIALIZING, PaymentAttemptStatus.ACTIVE] },
          },
          data: {
            status: PaymentAttemptStatus.ABANDONED,
            failureReason: "Order cancelled by customer.",
          },
        });
      }

      const trimmedReason = reason?.trim();
      const note = trimmedReason
        ? `Cancelled by customer. Reason: ${trimmedReason}`
        : "Cancelled by customer.";
      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: FulfillmentStatus.CANCELLED,
        note,
        timestamp: now.toISOString(),
        actor: { role: "customer", id: userId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          fulfillmentStatus: FulfillmentStatus.CANCELLED,
          deliveryPartnerId: null,
          deliveryOtp: null,
          assignedAt: null,
          courierAcceptedAt: null,
          otpFailedAttempts: 0,
          otpLockedUntil: null,
          statusHistory: nextHistory,
        },
        include: ORDER_DETAIL_INCLUDE,
      });

      return serializeOrderDetail(updated, { includeOtp: false });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function listCourierOrders(courierId: string): Promise<CourierOrderDTO[]> {
  const orders = await prisma.order.findMany({
    where: { deliveryPartnerId: courierId },
    include: COURIER_ORDER_INCLUDE,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });

  return orders.map(serializeCourierOrder);
}

export async function acceptAssignedOrder(params: {
  orderId: string;
  courierId: string;
}): Promise<CourierOrderDTO> {
  const { orderId, courierId } = params;

  return prisma.$transaction(
    async (tx) => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new DispatchError(404, "Order not found");
      }

      if (order.deliveryPartnerId !== courierId) {
        throw new DispatchError(403, "You are not assigned to this order.");
      }

      if (order.fulfillmentStatus !== FulfillmentStatus.ASSIGNED) {
        throw new DispatchError(409, "Only assigned orders can be accepted.");
      }

      if (order.courierAcceptedAt !== null) {
        throw new DispatchError(409, "Order has already been accepted.");
      }

      const now = new Date();
      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: FulfillmentStatus.ASSIGNED,
        note: "Courier accepted the delivery assignment.",
        timestamp: now.toISOString(),
        actor: { role: "courier", id: courierId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          courierAcceptedAt: now,
          statusHistory: nextHistory,
        },
        include: COURIER_ORDER_INCLUDE,
      });

      return serializeCourierOrder(updated);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function advanceCourierOrderStatus(params: {
  orderId: string;
  courierId: string;
  nextStatus: "PACKED" | "OUT_FOR_DELIVERY";
}): Promise<CourierOrderDTO> {
  const { orderId, courierId, nextStatus } = params;

  return prisma.$transaction(
    async (tx) => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new DispatchError(404, "Order not found");
      }

      if (order.deliveryPartnerId !== courierId) {
        throw new DispatchError(403, "You are not assigned to this order.");
      }

      if (nextStatus === FulfillmentStatus.PACKED) {
        if (order.fulfillmentStatus !== FulfillmentStatus.ASSIGNED) {
          throw new DispatchError(409, "Order must be in ASSIGNED status before marking PACKED.");
        }
        if (order.courierAcceptedAt === null) {
          throw new DispatchError(409, "Accept the order before marking it as packed.");
        }
      } else if (nextStatus === FulfillmentStatus.OUT_FOR_DELIVERY) {
        if (order.fulfillmentStatus !== FulfillmentStatus.PACKED) {
          throw new DispatchError(
            409,
            "Order must be PACKED before marking OUT_FOR_DELIVERY.",
          );
        }
        if (order.courierAcceptedAt === null) {
          throw new DispatchError(409, "Accept the order before starting delivery.");
        }
      } else {
        throw new DispatchError(400, "Invalid courier status transition.");
      }

      const now = new Date();
      const note =
        nextStatus === FulfillmentStatus.PACKED
          ? "Order packed and ready for delivery."
          : "Courier is out for delivery.";

      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: nextStatus,
        note,
        timestamp: now.toISOString(),
        actor: { role: "courier", id: courierId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          fulfillmentStatus: nextStatus,
          statusHistory: nextHistory,
        },
        include: COURIER_ORDER_INCLUDE,
      });

      return serializeCourierOrder(updated);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function verifyDeliveryOtp(params: {
  orderId: string;
  courierId: string;
  otp: string;
}): Promise<CourierOrderDTO> {
  const { orderId, courierId, otp } = params;

  type VerifyResult =
    | { ok: true; order: CourierOrderDTO }
    | { ok: false; status: number; message: string; extra?: Record<string, unknown> };

  const result: VerifyResult = await prisma.$transaction(
    async (tx): Promise<VerifyResult> => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        return { ok: false, status: 404, message: "Order not found" };
      }

      if (order.deliveryPartnerId !== courierId) {
        return { ok: false, status: 403, message: "You are not assigned to this order." };
      }

      if (order.fulfillmentStatus === FulfillmentStatus.DELIVERED || !order.deliveryOtp) {
        return {
          ok: false,
          status: 409,
          message: "Delivery OTP is no longer active for this order.",
        };
      }

      if (order.fulfillmentStatus !== FulfillmentStatus.OUT_FOR_DELIVERY) {
        return {
          ok: false,
          status: 409,
          message: "Order must be OUT_FOR_DELIVERY before verifying the delivery OTP.",
        };
      }

      const now = new Date();
      if (order.otpLockedUntil && order.otpLockedUntil.getTime() > now.getTime()) {
        return {
          ok: false,
          status: 429,
          message: "Too many incorrect OTP attempts. Please wait before trying again.",
          extra: {
            retryAfterSeconds: Math.ceil((order.otpLockedUntil.getTime() - now.getTime()) / 1000),
          },
        };
      }

      const expectedBuf = Buffer.from(order.deliveryOtp, "utf8");
      const providedBuf = Buffer.from(otp, "utf8");
      const matches =
        expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);

      if (!matches) {
        const lockoutExpired =
          order.otpLockedUntil !== null && order.otpLockedUntil.getTime() <= now.getTime();
        const baseAttempts = lockoutExpired ? 0 : order.otpFailedAttempts;
        const nextAttempts = baseAttempts + 1;

        if (nextAttempts >= MAX_OTP_ATTEMPTS) {
          const lockedUntil = new Date(now.getTime() + OTP_LOCKOUT_MS);
          await tx.order.update({
            where: { id: orderId },
            data: {
              otpFailedAttempts: nextAttempts,
              otpLockedUntil: lockedUntil,
            },
          });
          return {
            ok: false,
            status: 429,
            message: "Too many incorrect OTP attempts. Verification is temporarily locked.",
            extra: {
              retryAfterSeconds: Math.ceil(OTP_LOCKOUT_MS / 1000),
            },
          };
        }

        await tx.order.update({
          where: { id: orderId },
          data: {
            otpFailedAttempts: nextAttempts,
            otpLockedUntil: null,
          },
        });
        return {
          ok: false,
          status: 400,
          message: "Invalid delivery OTP. Please confirm the 6-digit code with the customer.",
          extra: {
            remainingAttempts: MAX_OTP_ATTEMPTS - nextAttempts,
          },
        };
      }

      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: FulfillmentStatus.DELIVERED,
        note: "Delivery confirmed via customer OTP.",
        timestamp: now.toISOString(),
        actor: { role: "courier", id: courierId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          fulfillmentStatus: FulfillmentStatus.DELIVERED,
          deliveryOtp: null,
          deliveredAt: now,
          otpFailedAttempts: 0,
          otpLockedUntil: null,
          statusHistory: nextHistory,
        },
        include: COURIER_ORDER_INCLUDE,
      });

      return { ok: true, order: serializeCourierOrder(updated) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  if (!result.ok) {
    throw new DispatchError(result.status, result.message, result.extra);
  }

  return result.order;
}

export async function guardAdminStatusUpdate(params: {
  orderId: string;
  targetStatus: FulfillmentStatus;
  note?: string;
  adminUserId: string;
}): Promise<OrderDetailDTO> {
  const { orderId, targetStatus, note, adminUserId } = params;

  if (targetStatus === FulfillmentStatus.DELIVERED) {
    throw new DispatchError(
      400,
      "Orders can only be marked DELIVERED by the assigned courier via OTP verification.",
    );
  }

  if (targetStatus === FulfillmentStatus.CANCELLED) {
    throw new DispatchError(
      400,
      "Order cancellation is not permitted through status updates.",
    );
  }

  return prisma.$transaction(
    async (tx) => {
      await lockOrderRow(tx, orderId);

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new DispatchError(404, "Order not found");
      }

      const isAllowedAdminReviewResolution =
        order.fulfillmentStatus === FulfillmentStatus.ADMIN_REVIEW &&
        order.paymentStatus === PaymentStatus.PAID &&
        targetStatus === FulfillmentStatus.CONFIRMED;

      if (!isAllowedAdminReviewResolution) {
        throw new DispatchError(
          409,
          `Transition from ${order.fulfillmentStatus} to ${targetStatus} is not permitted.`,
        );
      }

      const now = new Date();
      const nextHistory = appendHistory(order.statusHistory, {
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: targetStatus,
        note: note?.trim() || "Admin review resolved; order confirmed for dispatch.",
        timestamp: now.toISOString(),
        actor: { role: "admin", id: adminUserId },
      });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          fulfillmentStatus: targetStatus,
          statusHistory: nextHistory,
        },
        include: ORDER_DETAIL_INCLUDE,
      });

      return serializeOrderDetail(updated, { includeOtp: false });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
