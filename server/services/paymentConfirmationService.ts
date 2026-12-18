import { randomUUID } from "node:crypto";
import { prisma } from "../config/prisma.js";
import {
  FulfillmentStatus,
  PaymentAttemptStatus,
  PaymentEventStatus,
  PaymentStatus,
  Prisma,
  StockReservationStatus,
} from "../generated/prisma/client.js";
import {
  PaystackError,
  verifyTransaction,
  type VerifyTransactionResult,
} from "./paystackService.js";
import type { StatusHistoryEntry } from "./checkoutService.js";

export interface VerificationOutcome {
  outcome:
    | "CONFIRMED"
    | "ADMIN_REVIEW"
    | "ALREADY_PAID"
    | "CANCELLED_LATE_PAYMENT"
    | "ALREADY_HANDLED"
    | "IGNORED"
    | "FAILED"
    | "NOT_FOUND";
  orderId?: string;
  reason?: string;
}

function appendHistory(
  current: Prisma.JsonValue,
  entry: StatusHistoryEntry,
): Prisma.InputJsonValue {
  const arr = Array.isArray(current) ? [...(current as unknown as StatusHistoryEntry[])] : [];
  arr.push(entry);
  return arr as unknown as Prisma.InputJsonValue;
}

async function markPaymentEvent(
  tx: Prisma.TransactionClient,
  paymentEventId: string | undefined,
  status: PaymentEventStatus,
  now: Date,
  lastError: string | null = null,
) {
  if (!paymentEventId) return;
  await tx.paymentEvent.update({
    where: { id: paymentEventId },
    data: {
      processingStatus: status,
      processedAt: now,
      lastError,
    },
  });
}

export async function confirmVerifiedPaymentAttempt(
  attemptId: string,
  verified: VerifyTransactionResult,
  paymentEventId?: string,
  now: Date = new Date(),
): Promise<VerificationOutcome> {
  const attempt = await prisma.paymentAttempt.findUnique({
    where: { id: attemptId },
    include: {
      order: {
        select: { id: true, totalKobo: true },
      },
    },
  });

  if (!attempt) {
    if (paymentEventId) {
      await prisma.paymentEvent.update({
        where: { id: paymentEventId },
        data: {
          processingStatus: PaymentEventStatus.IGNORED,
          processedAt: now,
          lastError: `No payment attempt matches id ${attemptId}.`,
        },
      });
    }
    return { outcome: "NOT_FOUND", reason: "Payment attempt not found" };
  }

  const expectedAmount = attempt.order.totalKobo;
  const mismatchReasons: string[] = [];
  if (verified.status !== "success") {
    mismatchReasons.push(`status=${verified.status}`);
  }
  if (verified.currency !== "NGN") {
    mismatchReasons.push(`currency=${verified.currency}`);
  }
  if (verified.reference !== attempt.reference) {
    mismatchReasons.push(`reference=${verified.reference}`);
  }
  if (verified.amountKobo !== attempt.amountKobo || verified.amountKobo !== expectedAmount) {
    mismatchReasons.push(`amount=${verified.amountKobo} (expected ${expectedAmount})`);
  }

  if (mismatchReasons.length > 0) {
    const reason = `Paystack verification mismatch: ${mismatchReasons.join(", ")}`;
    await prisma.$transaction(
      async (tx) => {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: { providerStatus: verified.status || null },
        });
        await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.IGNORED, now, reason);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    console.warn(
      JSON.stringify({
        event: "payment.verify_mismatch",
        orderId: attempt.orderId,
        paymentAttemptId: attempt.id,
        reference: attempt.reference,
        reason,
      }),
    );

    return { outcome: "IGNORED", orderId: attempt.orderId, reason };
  }

  // Transactional confirmation, late-payment stock re-acquisition, or ADMIN_REVIEW routing
  const result = await prisma.$transaction(
    async (tx) => {
      const lockedOrders = await tx.$queryRaw<
        {
          id: string;
          paymentStatus: PaymentStatus;
          fulfillmentStatus: FulfillmentStatus;
          adminReviewReason: string | null;
          statusHistory: Prisma.JsonValue;
        }[]
      >`
        SELECT "id", "paymentStatus", "fulfillmentStatus", "adminReviewReason", "statusHistory"
        FROM "Order"
        WHERE "id" = ${attempt.orderId}
        FOR UPDATE
      `;

      if (lockedOrders.length === 0) {
        await markPaymentEvent(
          tx,
          paymentEventId,
          PaymentEventStatus.IGNORED,
          now,
          "Order no longer exists.",
        );
        return { outcome: "IGNORED" as const, reason: "Order not found" };
      }

      const order = lockedOrders[0];
      const currentAttempt = await tx.paymentAttempt.findUnique({
        where: { id: attempt.id },
        select: { id: true, status: true },
      });

      if (!currentAttempt) {
        await markPaymentEvent(
          tx,
          paymentEventId,
          PaymentEventStatus.IGNORED,
          now,
          "Payment attempt no longer exists.",
        );
        return { outcome: "NOT_FOUND" as const, orderId: order.id, reason: "Attempt not found" };
      }

      if (order.paymentStatus === PaymentStatus.PAID) {
        if (currentAttempt.status === PaymentAttemptStatus.SUCCEEDED) {
          // Idempotent replay for the already-confirmed attempt
          await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.PROCESSED, now, null);
          return { outcome: "ALREADY_PAID" as const, orderId: order.id };
        }

        // Duplicate verified charge on a second PaymentAttempt for an already-PAID order (INV-5)
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PaymentAttemptStatus.SUCCEEDED,
            providerStatus: "success",
            verifiedAt: now,
          },
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
            adminReviewReason: "DUPLICATE_PAYMENT_ATTEMPT",
            statusHistory: appendHistory(order.statusHistory, {
              paymentStatus: PaymentStatus.PAID,
              fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
              note: "Duplicate verified payment detected on a second payment attempt; routed to admin review without automatic refund.",
              timestamp: now.toISOString(),
            }),
          },
        });

        await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.PROCESSED, now, null);
        return {
          outcome: "ADMIN_REVIEW" as const,
          orderId: order.id,
          reason: "DUPLICATE_PAYMENT_ATTEMPT",
        };
      }

      if (order.fulfillmentStatus === FulfillmentStatus.CANCELLED) {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PaymentAttemptStatus.SUCCEEDED,
            providerStatus: "success",
            verifiedAt: now,
          },
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: PaymentStatus.PAID,
            paidAt: now,
            statusHistory: appendHistory(order.statusHistory, {
              paymentStatus: PaymentStatus.PAID,
              fulfillmentStatus: FulfillmentStatus.CANCELLED,
              note: "Late payment confirmed after customer cancellation; order remains cancelled for manual refund review without committing stock.",
              timestamp: now.toISOString(),
            }),
          },
        });

        await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.PROCESSED, now, null);
        return { outcome: "CANCELLED_LATE_PAYMENT" as const, orderId: order.id };
      }

      const activeReservations = await tx.stockReservation.findMany({
        where: {
          orderId: order.id,
          status: StockReservationStatus.ACTIVE,
        },
        orderBy: { productId: "asc" },
      });

      if (activeReservations.length > 0) {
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
          if (!balance) {
            throw new Error(`Missing InventoryBalance for product ${reservation.productId}`);
          }
          const nextOnHand = balance.onHand - reservation.quantity;
          const nextReserved = balance.reserved - reservation.quantity;
          const nextAvailable = nextOnHand - nextReserved;

          await tx.inventoryBalance.update({
            where: { id: balance.id },
            data: {
              onHand: nextOnHand,
              reserved: nextReserved,
            },
          });
          await tx.product.update({
            where: { id: reservation.productId },
            data: { stock: nextAvailable },
          });
          await tx.stockReservation.update({
            where: { id: reservation.id },
            data: {
              status: StockReservationStatus.COMMITTED,
              committedAt: now,
            },
          });
        }

        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PaymentAttemptStatus.SUCCEEDED,
            providerStatus: "success",
            verifiedAt: now,
          },
        });

        await tx.paymentAttempt.updateMany({
          where: {
            orderId: order.id,
            id: { not: attempt.id },
            status: { in: [PaymentAttemptStatus.INITIALIZING, PaymentAttemptStatus.ACTIVE] },
          },
          data: { status: PaymentAttemptStatus.ABANDONED },
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: PaymentStatus.PAID,
            fulfillmentStatus: FulfillmentStatus.CONFIRMED,
            paidAt: now,
            statusHistory: appendHistory(order.statusHistory, {
              paymentStatus: PaymentStatus.PAID,
              fulfillmentStatus: FulfillmentStatus.CONFIRMED,
              note: "Payment verified via Paystack and stock committed.",
              timestamp: now.toISOString(),
            }),
          },
        });

        await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.PROCESSED, now, null);
        return { outcome: "CONFIRMED" as const, orderId: order.id };
      }

      // Late verified payment after stock hold was released (E03-REQ-12):
      // Attempt all-or-nothing stock re-acquisition at original quoted order price.
      const orderItems = await tx.orderItem.findMany({
        where: { orderId: order.id },
        orderBy: { productId: "asc" },
      });

      const productIds = orderItems.map((item) => item.productId);
      const lockedBalances =
        productIds.length > 0
          ? await tx.$queryRaw<
              { id: string; productId: string; onHand: number; reserved: number }[]
            >`
              SELECT "id", "productId", "onHand", "reserved"
              FROM "InventoryBalance"
              WHERE "productId" = ANY(${productIds}::text[])
              ORDER BY "productId" ASC
              FOR UPDATE
            `
          : [];
      const balanceByProductId = new Map(lockedBalances.map((b) => [b.productId, b]));

      const allItemsAvailable =
        orderItems.length > 0 &&
        orderItems.every((item) => {
          const balance = balanceByProductId.get(item.productId);
          return Boolean(balance && balance.onHand - balance.reserved >= item.unitsRequired);
        });

      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: PaymentAttemptStatus.SUCCEEDED,
          providerStatus: "success",
          verifiedAt: now,
        },
      });

      await tx.paymentAttempt.updateMany({
        where: {
          orderId: order.id,
          id: { not: attempt.id },
          status: { in: [PaymentAttemptStatus.INITIALIZING, PaymentAttemptStatus.ACTIVE] },
        },
        data: { status: PaymentAttemptStatus.ABANDONED },
      });

      if (allItemsAvailable) {
        const batchId = randomUUID();
        for (const item of orderItems) {
          const balance = balanceByProductId.get(item.productId)!;
          const nextOnHand = balance.onHand - item.unitsRequired;
          const nextAvailable = nextOnHand - balance.reserved;

          await tx.inventoryBalance.update({
            where: { id: balance.id },
            data: { onHand: nextOnHand },
          });
          await tx.product.update({
            where: { id: item.productId },
            data: { stock: nextAvailable },
          });
          await tx.stockReservation.create({
            data: {
              batchId,
              orderId: order.id,
              inventoryBalanceId: balance.id,
              productId: item.productId,
              quantity: item.unitsRequired,
              status: StockReservationStatus.COMMITTED,
              expiresAt: now,
              committedAt: now,
            },
          });
        }

        await tx.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: PaymentStatus.PAID,
            fulfillmentStatus: FulfillmentStatus.CONFIRMED,
            paidAt: now,
            statusHistory: appendHistory(order.statusHistory, {
              paymentStatus: PaymentStatus.PAID,
              fulfillmentStatus: FulfillmentStatus.CONFIRMED,
              note: "Late payment verified via Paystack; stock reacquired at original order price and committed.",
              timestamp: now.toISOString(),
            }),
          },
        });

        await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.PROCESSED, now, null);
        return { outcome: "CONFIRMED" as const, orderId: order.id };
      }

      // Any item short: deduct zero stock, mark PAID / ADMIN_REVIEW, never auto-refund (INV-4, INV-5)
      await tx.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: PaymentStatus.PAID,
          fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
          paidAt: now,
          adminReviewReason: "LATE_PAYMENT_INSUFFICIENT_STOCK",
          statusHistory: appendHistory(order.statusHistory, {
            paymentStatus: PaymentStatus.PAID,
            fulfillmentStatus: FulfillmentStatus.ADMIN_REVIEW,
            note: "Late payment verified after stock release, but one or more items were unavailable; routed to admin review without automatic refund.",
            timestamp: now.toISOString(),
          }),
        },
      });

      await markPaymentEvent(tx, paymentEventId, PaymentEventStatus.PROCESSED, now, null);
      return {
        outcome: "ADMIN_REVIEW" as const,
        orderId: order.id,
        reason: "LATE_PAYMENT_INSUFFICIENT_STOCK",
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  if (result.outcome === "ADMIN_REVIEW") {
    console.warn(
      JSON.stringify({
        event:
          result.reason === "DUPLICATE_PAYMENT_ATTEMPT"
            ? "payment.duplicate_charge_detected"
            : "payment.late_payment_admin_review",
        orderId: attempt.orderId,
        paymentAttemptId: attempt.id,
        reference: attempt.reference,
        reason: result.reason,
      }),
    );
  } else {
    console.info(
      JSON.stringify({
        event: "payment.confirmation_result",
        orderId: attempt.orderId,
        paymentAttemptId: attempt.id,
        reference: attempt.reference,
        outcome: result.outcome,
      }),
    );
  }

  return result;
}

export async function verifyAndConfirmPaystackEvent(
  paymentEventId: string,
): Promise<VerificationOutcome> {
  const event = await prisma.paymentEvent.findUnique({
    where: { id: paymentEventId },
  });

  if (!event) {
    return { outcome: "NOT_FOUND" };
  }

  if (
    event.processingStatus === PaymentEventStatus.PROCESSED ||
    event.processingStatus === PaymentEventStatus.IGNORED
  ) {
    return { outcome: "ALREADY_HANDLED" };
  }

  if (!event.reference) {
    await prisma.paymentEvent.update({
      where: { id: event.id },
      data: {
        processingStatus: PaymentEventStatus.IGNORED,
        processedAt: new Date(),
        lastError: "Webhook payload did not include a transaction reference.",
      },
    });
    return { outcome: "IGNORED", reason: "Missing reference" };
  }

  const attempt = await prisma.paymentAttempt.findUnique({
    where: { reference: event.reference },
    select: { id: true, orderId: true, reference: true },
  });

  if (!attempt) {
    await prisma.paymentEvent.update({
      where: { id: event.id },
      data: {
        processingStatus: PaymentEventStatus.IGNORED,
        processedAt: new Date(),
        lastError: `No payment attempt matches reference ${event.reference}.`,
      },
    });
    return { outcome: "IGNORED", reason: "Unknown payment reference" };
  }

  if (!event.paymentAttemptId) {
    await prisma.paymentEvent.update({
      where: { id: event.id },
      data: { paymentAttemptId: attempt.id },
    });
  }

  // Authoritative verification against Paystack API (outside DB transaction)
  let verified: VerifyTransactionResult;
  try {
    verified = await verifyTransaction(attempt.reference);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Paystack verification failed.";
    if (error instanceof PaystackError && error.retryable) {
      await prisma.paymentEvent.update({
        where: { id: event.id },
        data: { lastError: message },
      });
      throw error;
    }

    await prisma.paymentEvent.update({
      where: { id: event.id },
      data: {
        processingStatus: PaymentEventStatus.FAILED,
        processedAt: new Date(),
        lastError: message,
      },
    });
    return { outcome: "FAILED", orderId: attempt.orderId, reason: message };
  }

  return confirmVerifiedPaymentAttempt(attempt.id, verified, event.id);
}
