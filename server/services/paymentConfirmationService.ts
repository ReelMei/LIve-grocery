import { prisma } from "../config/prisma.js";
import {
  FulfillmentStatus,
  PaymentAttemptStatus,
  PaymentEventStatus,
  PaymentStatus,
  Prisma,
  StockReservationStatus,
} from "../generated/prisma/client.js";
import { PaystackError, verifyTransaction } from "./paystackService.js";
import type { StatusHistoryEntry } from "./checkoutService.js";

export interface VerificationOutcome {
  outcome:
    | "CONFIRMED"
    | "ALREADY_PAID"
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
    include: {
      order: {
        select: { id: true, totalKobo: true },
      },
    },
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
  let verified;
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
        await tx.paymentEvent.update({
          where: { id: event.id },
          data: {
            processingStatus: PaymentEventStatus.IGNORED,
            processedAt: new Date(),
            lastError: reason,
          },
        });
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

  // Transactional confirmation & single-commit stock deduction
  const result = await prisma.$transaction(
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
        WHERE "id" = ${attempt.orderId}
        FOR UPDATE
      `;

      if (lockedOrders.length === 0) {
        await tx.paymentEvent.update({
          where: { id: event.id },
          data: {
            processingStatus: PaymentEventStatus.IGNORED,
            processedAt: new Date(),
            lastError: "Order no longer exists.",
          },
        });
        return { outcome: "IGNORED" as const, reason: "Order not found" };
      }

      const order = lockedOrders[0];
      const now = new Date();

      if (order.paymentStatus === PaymentStatus.PAID) {
        await tx.paymentEvent.update({
          where: { id: event.id },
          data: {
            processingStatus: PaymentEventStatus.PROCESSED,
            processedAt: now,
            lastError: null,
          },
        });
        return { outcome: "ALREADY_PAID" as const, orderId: order.id };
      }

      const activeReservations = await tx.stockReservation.findMany({
        where: {
          orderId: order.id,
          status: StockReservationStatus.ACTIVE,
        },
        orderBy: { productId: "asc" },
      });

      if (activeReservations.length === 0) {
        await tx.paymentEvent.update({
          where: { id: event.id },
          data: {
            processingStatus: PaymentEventStatus.IGNORED,
            processedAt: now,
            lastError: "No active stock reservation found to commit.",
          },
        });
        return {
          outcome: "IGNORED" as const,
          orderId: order.id,
          reason: "No active stock reservation",
        };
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

      await tx.paymentEvent.update({
        where: { id: event.id },
        data: {
          processingStatus: PaymentEventStatus.PROCESSED,
          processedAt: now,
          lastError: null,
        },
      });

      return { outcome: "CONFIRMED" as const, orderId: order.id };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  console.info(
    JSON.stringify({
      event: "payment.confirmation_result",
      orderId: attempt.orderId,
      paymentAttemptId: attempt.id,
      reference: attempt.reference,
      outcome: result.outcome,
    }),
  );

  return result;
}
