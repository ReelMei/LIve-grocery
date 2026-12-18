import { prisma } from "../config/prisma.js";
import {
  FulfillmentStatus,
  PaymentAttemptStatus,
  PaymentStatus,
  Prisma,
  StockReservationStatus,
} from "../generated/prisma/client.js";
import type { StatusHistoryEntry } from "./checkoutService.js";
import { confirmVerifiedPaymentAttempt } from "./paymentConfirmationService.js";
import {
  PaystackError,
  verifyTransaction,
  type VerifyTransactionResult,
} from "./paystackService.js";

export const EXTENSION_HOLD_MS = 10 * 60 * 1000;
export const STALE_INITIALIZING_MS = 2 * 60 * 1000;

export interface ExpiryCheckResult {
  outcome: "SKIPPED" | "CONFIRMED" | "ADMIN_REVIEW" | "EXTENDED" | "RELEASED";
  orderId: string;
  extendedUntil?: string;
  reason?: string;
}

export interface SweepResult {
  staleInitializingCleaned: number;
  checked: number;
  extended: number;
  released: number;
  confirmed: number;
  adminReview: number;
}

export interface ReconcileResult {
  checked: number;
  confirmed: number;
  adminReview: number;
  closedOrders: number;
}

function appendHistory(
  current: Prisma.JsonValue,
  entry: StatusHistoryEntry,
): Prisma.InputJsonValue {
  const arr = Array.isArray(current) ? [...(current as unknown as StatusHistoryEntry[])] : [];
  arr.push(entry);
  return arr as unknown as Prisma.InputJsonValue;
}

export async function releaseActiveReservationsInTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  now: Date,
  batchId?: string,
): Promise<number> {
  const activeReservations = await tx.stockReservation.findMany({
    where: {
      orderId,
      status: StockReservationStatus.ACTIVE,
      ...(batchId ? { batchId } : {}),
    },
    orderBy: { productId: "asc" },
  });

  if (activeReservations.length === 0) {
    return 0;
  }

  const productIds = activeReservations.map((r) => r.productId);
  const lockedBalances = await tx.$queryRaw<
    { id: string; productId: string; onHand: number; reserved: number }[]
  >`
    SELECT "id", "productId", "onHand", "reserved"
    FROM "InventoryBalance"
    WHERE "productId" = ANY(${productIds}::text[])
    ORDER BY "productId" ASC
    FOR UPDATE
  `;
  const balanceByProductId = new Map(lockedBalances.map((b) => [b.productId, b]));

  for (const reservation of activeReservations) {
    const balance = balanceByProductId.get(reservation.productId);
    if (balance) {
      const nextReserved = Math.max(0, balance.reserved - reservation.quantity);
      const nextAvailable = balance.onHand - nextReserved;
      await tx.inventoryBalance.update({
        where: { id: balance.id },
        data: { reserved: nextReserved },
      });
      await tx.product.update({
        where: { id: reservation.productId },
        data: { stock: nextAvailable },
      });
    }
    await tx.stockReservation.update({
      where: { id: reservation.id },
      data: {
        status: StockReservationStatus.RELEASED,
        releasedAt: now,
      },
    });
  }

  return activeReservations.length;
}

export async function processReservationExpiryCheck(params: {
  orderId: string;
  paymentAttemptId: string;
  reservationBatchId?: string;
  now?: Date;
}): Promise<ExpiryCheckResult> {
  const { orderId, paymentAttemptId, reservationBatchId } = params;
  const now = params.now ?? new Date();

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, paymentStatus: true, fulfillmentStatus: true },
  });
  if (!order || order.paymentStatus === PaymentStatus.PAID) {
    return { outcome: "SKIPPED", orderId, reason: "Order not found or already paid" };
  }

  const activeBefore = await prisma.stockReservation.findMany({
    where: {
      orderId,
      status: StockReservationStatus.ACTIVE,
      ...(reservationBatchId ? { batchId: reservationBatchId } : {}),
    },
    select: { id: true, expiresAt: true, extendedAt: true },
  });
  if (activeBefore.length === 0) {
    return { outcome: "SKIPPED", orderId, reason: "No active reservations" };
  }
  if (!activeBefore.some((r) => r.expiresAt.getTime() <= now.getTime())) {
    return { outcome: "SKIPPED", orderId, reason: "Reservation hold has not expired yet" };
  }

  const attempt = await prisma.paymentAttempt.findUnique({
    where: { id: paymentAttemptId },
    select: { id: true, reference: true, status: true, providerStatus: true },
  });
  if (!attempt) {
    return { outcome: "SKIPPED", orderId, reason: "Payment attempt not found" };
  }
  if (
    attempt.status !== PaymentAttemptStatus.ACTIVE &&
    attempt.status !== PaymentAttemptStatus.INITIALIZING
  ) {
    return { outcome: "SKIPPED", orderId, reason: "Payment attempt is no longer active" };
  }

  // Call Paystack outside any DB transaction (AD-5)
  let verified: VerifyTransactionResult | null = null;
  let paystackUnreachable = false;
  let verifyErrorMessage: string | null = null;

  try {
    verified = await verifyTransaction(attempt.reference);
  } catch (error) {
    verifyErrorMessage =
      error instanceof Error ? error.message : "Failed to contact Paystack for verification.";
    if (error instanceof PaystackError) {
      paystackUnreachable = error.retryable;
    } else {
      paystackUnreachable = true;
    }
  }

  if (verified && verified.status === "success") {
    const confirmed = await confirmVerifiedPaymentAttempt(attempt.id, verified, undefined, now);
    if (confirmed.outcome === "CONFIRMED" || confirmed.outcome === "ALREADY_PAID") {
      return { outcome: "CONFIRMED", orderId };
    }
    if (confirmed.outcome === "ADMIN_REVIEW") {
      return { outcome: "ADMIN_REVIEW", orderId, reason: confirmed.reason };
    }
  }

  const isPendingOrOngoing =
    verified !== null && (verified.status === "pending" || verified.status === "ongoing");

  const txResult = await prisma.$transaction(
    async (tx) => {
      const lockedOrders = await tx.$queryRaw<
        {
          id: string;
          paymentStatus: PaymentStatus;
          fulfillmentStatus: FulfillmentStatus;
          statusHistory: Prisma.JsonValue;
        }[]
      >`
        SELECT "id", "paymentStatus", "fulfillmentStatus", "statusHistory"
        FROM "Order"
        WHERE "id" = ${orderId}
        FOR UPDATE
      `;

      if (lockedOrders.length === 0) {
        return { outcome: "SKIPPED" as const, orderId, reason: "Order not found" };
      }
      const lockedOrder = lockedOrders[0];
      if (lockedOrder.paymentStatus === PaymentStatus.PAID) {
        return { outcome: "SKIPPED" as const, orderId, reason: "Order already paid" };
      }

      const activeReservations = await tx.stockReservation.findMany({
        where: {
          orderId,
          status: StockReservationStatus.ACTIVE,
          ...(reservationBatchId ? { batchId: reservationBatchId } : {}),
        },
        orderBy: { productId: "asc" },
      });

      if (activeReservations.length === 0) {
        return { outcome: "SKIPPED" as const, orderId, reason: "No active reservations" };
      }
      if (!activeReservations.some((r) => r.expiresAt.getTime() <= now.getTime())) {
        return {
          outcome: "SKIPPED" as const,
          orderId,
          reason: "Reservation hold has not expired yet",
        };
      }

      const currentAttempt = await tx.paymentAttempt.findUnique({
        where: { id: attempt.id },
        select: { status: true },
      });
      if (
        !currentAttempt ||
        (currentAttempt.status !== PaymentAttemptStatus.ACTIVE &&
          currentAttempt.status !== PaymentAttemptStatus.INITIALIZING)
      ) {
        return {
          outcome: "SKIPPED" as const,
          orderId,
          reason: "Payment attempt is no longer active",
        };
      }

      const alreadyExtended = activeReservations.some((r) => r.extendedAt !== null);
      const shouldExtend = !alreadyExtended && (isPendingOrOngoing || paystackUnreachable);

      if (shouldExtend) {
        const baseExpiresAt = activeReservations[0].expiresAt;
        const newExpiresAt = new Date(baseExpiresAt.getTime() + EXTENSION_HOLD_MS);

        await tx.stockReservation.updateMany({
          where: { id: { in: activeReservations.map((r) => r.id) } },
          data: {
            expiresAt: newExpiresAt,
            extendedAt: now,
          },
        });

        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            providerStatus: verified?.status ?? attempt.providerStatus,
          },
        });

        await tx.order.update({
          where: { id: orderId },
          data: {
            statusHistory: appendHistory(lockedOrder.statusHistory, {
              paymentStatus: lockedOrder.paymentStatus,
              fulfillmentStatus: lockedOrder.fulfillmentStatus,
              note: paystackUnreachable
                ? "Stock hold extended once by 10 minutes while Paystack verification is temporarily unreachable."
                : "Stock hold extended once by 10 minutes while payment remains pending.",
              timestamp: now.toISOString(),
            }),
          },
        });

        return {
          outcome: "EXTENDED" as const,
          orderId,
          extendedUntil: newExpiresAt.toISOString(),
        };
      }

      // Release stock holds, expire attempt (keeping reconcileUntil active), mark order EXPIRED/AWAITING_PAYMENT
      await releaseActiveReservationsInTx(tx, orderId, now, reservationBatchId);

      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: PaymentAttemptStatus.EXPIRED,
          providerStatus: verified?.status ?? attempt.providerStatus,
          failureReason:
            verified?.gatewayResponse ||
            verifyErrorMessage ||
            "Stock reservation expired before payment was confirmed.",
        },
      });

      await tx.order.update({
        where: { id: orderId },
        data: {
          paymentStatus: PaymentStatus.EXPIRED,
          statusHistory: appendHistory(lockedOrder.statusHistory, {
            paymentStatus: PaymentStatus.EXPIRED,
            fulfillmentStatus: lockedOrder.fulfillmentStatus,
            note: alreadyExtended
              ? "Extended stock hold expired at 40 minutes; stock released while reconciliation continues."
              : "Stock hold expired before payment confirmation; stock released while reconciliation continues.",
            timestamp: now.toISOString(),
          }),
        },
      });

      return { outcome: "RELEASED" as const, orderId };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  console.info(
    JSON.stringify({
      event: "reservation.expiry_check",
      orderId,
      paymentAttemptId,
      outcome: txResult.outcome,
      extendedUntil: "extendedUntil" in txResult ? txResult.extendedUntil : undefined,
    }),
  );

  return txResult;
}

export async function sweepExpiredReservations(now: Date = new Date()): Promise<SweepResult> {
  const result: SweepResult = {
    staleInitializingCleaned: 0,
    checked: 0,
    extended: 0,
    released: 0,
    confirmed: 0,
    adminReview: 0,
  };

  // 1. Clean up PaymentAttempts stuck in INITIALIZING for > 2 minutes
  const staleCutoff = new Date(now.getTime() - STALE_INITIALIZING_MS);
  const staleAttempts = await prisma.paymentAttempt.findMany({
    where: {
      status: PaymentAttemptStatus.INITIALIZING,
      createdAt: { lte: staleCutoff },
    },
    select: { id: true, orderId: true },
    orderBy: { createdAt: "asc" },
  });

  for (const stale of staleAttempts) {
    const cleaned = await prisma.$transaction(
      async (tx) => {
        const lockedOrders = await tx.$queryRaw<
          {
            id: string;
            paymentStatus: PaymentStatus;
            fulfillmentStatus: FulfillmentStatus;
            statusHistory: Prisma.JsonValue;
          }[]
        >`
          SELECT "id", "paymentStatus", "fulfillmentStatus", "statusHistory"
          FROM "Order"
          WHERE "id" = ${stale.orderId}
          FOR UPDATE
        `;
        if (lockedOrders.length === 0 || lockedOrders[0].paymentStatus === PaymentStatus.PAID) {
          return false;
        }

        const attemptRow = await tx.paymentAttempt.findUnique({
          where: { id: stale.id },
          select: { status: true },
        });
        if (!attemptRow || attemptRow.status !== PaymentAttemptStatus.INITIALIZING) {
          return false;
        }

        await releaseActiveReservationsInTx(tx, stale.orderId, now);

        await tx.paymentAttempt.update({
          where: { id: stale.id },
          data: {
            status: PaymentAttemptStatus.FAILED,
            failureReason: "Payment initialization timed out.",
          },
        });

        await tx.order.update({
          where: { id: stale.orderId },
          data: {
            paymentStatus: PaymentStatus.FAILED,
            statusHistory: appendHistory(lockedOrders[0].statusHistory, {
              paymentStatus: PaymentStatus.FAILED,
              fulfillmentStatus: lockedOrders[0].fulfillmentStatus,
              note: "Stale payment initialization timed out; stock hold released.",
              timestamp: now.toISOString(),
            }),
          },
        });

        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    if (cleaned) {
      result.staleInitializingCleaned += 1;
    }
  }

  // 2. Sweep ACTIVE StockReservations past expiresAt
  const expiredRows = await prisma.stockReservation.findMany({
    where: {
      status: StockReservationStatus.ACTIVE,
      expiresAt: { lte: now },
    },
    distinct: ["orderId"],
    select: { orderId: true, batchId: true },
    orderBy: { expiresAt: "asc" },
  });

  for (const row of expiredRows) {
    const latestAttempt = await prisma.paymentAttempt.findFirst({
      where: { orderId: row.orderId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (!latestAttempt) {
      await prisma.$transaction(
        async (tx) => {
          const lockedOrders = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "Order" WHERE "id" = ${row.orderId} FOR UPDATE
          `;
          if (lockedOrders.length === 0) return;
          await releaseActiveReservationsInTx(tx, row.orderId, now, row.batchId);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
      result.released += 1;
      continue;
    }

    result.checked += 1;
    const outcome = await processReservationExpiryCheck({
      orderId: row.orderId,
      paymentAttemptId: latestAttempt.id,
      reservationBatchId: row.batchId,
      now,
    });

    if (outcome.outcome === "EXTENDED") result.extended += 1;
    else if (outcome.outcome === "RELEASED") result.released += 1;
    else if (outcome.outcome === "CONFIRMED") result.confirmed += 1;
    else if (outcome.outcome === "ADMIN_REVIEW") result.adminReview += 1;
  }

  return result;
}

export async function reconcileUnconfirmedPayments(
  now: Date = new Date(),
): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    checked: 0,
    confirmed: 0,
    adminReview: 0,
    closedOrders: 0,
  };

  // 1. Verify ACTIVE or EXPIRED attempts still inside reconcileUntil window
  const attempts = await prisma.paymentAttempt.findMany({
    where: {
      status: { in: [PaymentAttemptStatus.ACTIVE, PaymentAttemptStatus.EXPIRED] },
      reconcileUntil: { gt: now },
      order: {
        paymentStatus: { not: PaymentStatus.PAID },
      },
    },
    select: { id: true, orderId: true, reference: true },
    orderBy: { createdAt: "asc" },
  });

  for (const attempt of attempts) {
    result.checked += 1;
    let verified: VerifyTransactionResult;
    try {
      verified = await verifyTransaction(attempt.reference);
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: "payment.reconcile_verify_failed",
          orderId: attempt.orderId,
          paymentAttemptId: attempt.id,
          reference: attempt.reference,
          reason: error instanceof Error ? error.message : "Unknown error",
        }),
      );
      continue;
    }

    if (verified.status === "success") {
      const outcome = await confirmVerifiedPaymentAttempt(attempt.id, verified, undefined, now);
      if (outcome.outcome === "CONFIRMED") result.confirmed += 1;
      else if (outcome.outcome === "ADMIN_REVIEW") result.adminReview += 1;
    } else {
      await prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: { providerStatus: verified.status || null },
      });
    }
  }

  // 2. Close unpaid orders whose 24-hour retryExpiresAt window has elapsed
  const expiredOrders = await prisma.order.findMany({
    where: {
      paymentStatus: {
        in: [PaymentStatus.PENDING, PaymentStatus.FAILED, PaymentStatus.EXPIRED],
      },
      fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
      retryExpiresAt: { lte: now },
    },
    select: { id: true },
    orderBy: { retryExpiresAt: "asc" },
  });

  for (const candidate of expiredOrders) {
    const closed = await prisma.$transaction(
      async (tx) => {
        const lockedOrders = await tx.$queryRaw<
          {
            id: string;
            paymentStatus: PaymentStatus;
            fulfillmentStatus: FulfillmentStatus;
            retryExpiresAt: Date;
            statusHistory: Prisma.JsonValue;
          }[]
        >`
          SELECT "id", "paymentStatus", "fulfillmentStatus", "retryExpiresAt", "statusHistory"
          FROM "Order"
          WHERE "id" = ${candidate.id}
          FOR UPDATE
        `;
        if (lockedOrders.length === 0) return false;
        const order = lockedOrders[0];
        if (
          order.paymentStatus === PaymentStatus.PAID ||
          order.fulfillmentStatus !== FulfillmentStatus.AWAITING_PAYMENT ||
          order.retryExpiresAt.getTime() > now.getTime()
        ) {
          return false;
        }

        await releaseActiveReservationsInTx(tx, order.id, now);

        await tx.paymentAttempt.updateMany({
          where: {
            orderId: order.id,
            status: { in: [PaymentAttemptStatus.INITIALIZING, PaymentAttemptStatus.ACTIVE] },
          },
          data: {
            status: PaymentAttemptStatus.EXPIRED,
            failureReason: "Order retry window elapsed.",
          },
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: PaymentStatus.EXPIRED,
            fulfillmentStatus: FulfillmentStatus.CANCELLED,
            statusHistory: appendHistory(order.statusHistory, {
              paymentStatus: PaymentStatus.EXPIRED,
              fulfillmentStatus: FulfillmentStatus.CANCELLED,
              note: "Order closed after the 24-hour payment retry window elapsed.",
              timestamp: now.toISOString(),
            }),
          },
        });

        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    if (closed) {
      result.closedOrders += 1;
    }
  }

  return result;
}
