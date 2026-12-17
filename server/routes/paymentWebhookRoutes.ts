import { createHash } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { prisma } from "../config/prisma.js";
import { PaymentEventStatus, Prisma } from "../generated/prisma/client.js";
import { inngest } from "../inngest/index.js";
import { verifyWebhookSignature } from "../services/paystackService.js";

const paymentWebhookRouter = Router();

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

paymentWebhookRouter.post("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawBody = req.body;
    const signature = req.get("x-paystack-signature");

    if (!Buffer.isBuffer(rawBody) || !verifyWebhookSignature(rawBody, signature)) {
      return res.status(401).json({ message: "Invalid Paystack webhook signature." });
    }

    let payload: { event?: unknown; data?: { id?: unknown; reference?: unknown } };
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.status(400).json({ message: "Invalid webhook JSON payload." });
    }

    if (!payload || typeof payload !== "object") {
      return res.status(400).json({ message: "Invalid webhook JSON payload." });
    }

    const eventType =
      typeof payload.event === "string" && payload.event.trim().length > 0
        ? payload.event.trim()
        : "unknown";
    const providerEventKey =
      payload.data?.id !== undefined && payload.data?.id !== null
        ? String(payload.data.id)
        : createHash("sha256").update(rawBody).digest("hex");
    const reference =
      typeof payload.data?.reference === "string" && payload.data.reference.trim().length > 0
        ? payload.data.reference.trim()
        : null;

    const matchingAttempt = reference
      ? await prisma.paymentAttempt.findUnique({
          where: { reference },
          select: { id: true },
        })
      : null;

    let paymentEventId: string;
    let shouldEmit = false;

    try {
      const created = await prisma.paymentEvent.create({
        data: {
          provider: "PAYSTACK",
          eventType,
          providerEventKey,
          reference,
          paymentAttemptId: matchingAttempt?.id ?? null,
          signatureValid: true,
          payload: payload as unknown as Prisma.InputJsonValue,
          processingStatus: PaymentEventStatus.RECEIVED,
        },
        select: { id: true },
      });
      paymentEventId = created.id;
      shouldEmit = true;
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
      const existing = await prisma.paymentEvent.findUnique({
        where: {
          provider_eventType_providerEventKey: {
            provider: "PAYSTACK",
            eventType,
            providerEventKey,
          },
        },
        select: { id: true, processingStatus: true },
      });
      if (!existing) {
        return res.status(200).json({ received: true });
      }
      paymentEventId = existing.id;
      shouldEmit = existing.processingStatus === PaymentEventStatus.RECEIVED;
    }

    console.info(
      JSON.stringify({
        event: "payment.webhook_received",
        paymentEventId,
        eventType,
        reference,
        duplicate: !shouldEmit,
      }),
    );

    if (shouldEmit) {
      try {
        await inngest.send({
          name: "payment/paystack.received",
          data: {
            paymentEventId,
            reference: reference ?? "",
            eventType,
          },
        });
      } catch (emitError) {
        console.warn(
          JSON.stringify({
            event: "payment.webhook_inngest_send_failed",
            paymentEventId,
            reference,
            reason: emitError instanceof Error ? emitError.message : "Unknown error",
          }),
        );
      }
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    return next(error);
  }
});

export default paymentWebhookRouter;
