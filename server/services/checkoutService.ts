import { createHash, randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../config/prisma.js";
import {
  FulfillmentStatus,
  InventoryMode,
  PaymentAttemptStatus,
  PaymentStatus,
  Prisma,
  StockReservationStatus,
} from "../generated/prisma/client.js";
import { initializeTransaction, PaystackError } from "./paystackService.js";

const RESERVATION_HOLD_MS = 30 * 60 * 1000;
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type OrderNextAction =
  | "CONTINUE_PAYMENT"
  | "WAIT_FOR_CONFIRMATION"
  | "RETRY_PAYMENT"
  | "TRACK_ORDER"
  | "AWAIT_ADMIN_REVIEW"
  | "NONE";

export interface ShippingAddressSnapshot {
  label: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  lat: number | null;
  lng: number | null;
}

export interface StatusHistoryEntry {
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  note: string;
  timestamp: string;
}

export interface DeliverySettingsDTO {
  id: "default";
  flatFeeKobo: number;
  freeDeliveryThresholdKobo: number | null;
  updatedAt: string;
}

export interface PaymentAttemptSummaryDTO {
  id: string;
  reference: string;
  amountKobo: number;
  currency: string;
  status: PaymentAttemptStatus;
  authorizationUrl: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface OrderItemDTO {
  id: string;
  productId: string;
  productName: string;
  productImage: string;
  inventoryMode: InventoryMode;
  basePortionSize: number;
  portionUnit: string;
  portions: number;
  unitsRequired: number;
  unitPriceKobo: number;
  lineTotalKobo: number;
}

export interface OrderSummaryDTO {
  id: string;
  currency: string;
  subtotalKobo: number;
  deliveryFeeKobo: number;
  taxKobo: number;
  totalKobo: number;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  nextAction: OrderNextAction;
  retryExpiresAt: string;
  paidAt: string | null;
  createdAt: string;
  latestPaymentAttempt: PaymentAttemptSummaryDTO | null;
  items: OrderItemDTO[];
}

export interface OrderDetailDTO extends OrderSummaryDTO {
  addressId: string | null;
  shippingAddress: ShippingAddressSnapshot;
  adminReviewReason: string | null;
  statusHistory: StatusHistoryEntry[];
  deliveryPartner: {
    name: string;
    phone: string;
    avatar?: string | null;
    vehicleType?: string | null;
  } | null;
  deliveryOtp: string | null;
  liveLocation: { lat: number; lng: number } | null;
}

export class CheckoutError extends Error {
  readonly status: number;
  readonly extra?: Record<string, unknown>;

  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.name = "CheckoutError";
    this.status = status;
    this.extra = extra;
  }
}

export interface CheckoutItemInput {
  productId: string;
  portions: number;
}

export interface InlineAddressInput {
  label: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  isDefault?: boolean;
}

export type CheckoutInput =
  | {
      addressId: string;
      items: CheckoutItemInput[];
    }
  | {
      address: InlineAddressInput;
      saveAddress?: boolean;
      items: CheckoutItemInput[];
    };

export async function getDeliverySettings(
  client: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<DeliverySettingsDTO> {
  const row = await client.deliverySettings.findUnique({
    where: { id: "default" },
  });

  if (!row) {
    return {
      id: "default",
      flatFeeKobo: 0,
      freeDeliveryThresholdKobo: null,
      updatedAt: new Date(0).toISOString(),
    };
  }

  return {
    id: "default",
    flatFeeKobo: row.flatFeeKobo,
    freeDeliveryThresholdKobo: row.freeDeliveryThresholdKobo,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function calculateDeliveryFeeKobo(
  subtotalKobo: number,
  settings: Pick<DeliverySettingsDTO, "flatFeeKobo" | "freeDeliveryThresholdKobo">,
): number {
  if (
    settings.freeDeliveryThresholdKobo !== null &&
    subtotalKobo >= settings.freeDeliveryThresholdKobo
  ) {
    return 0;
  }
  return settings.flatFeeKobo;
}

export function computeNextAction(
  order: {
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
    retryExpiresAt: Date;
  },
  latestAttempt: {
    status: PaymentAttemptStatus;
    authorizationUrl: string | null;
  } | null,
  now = new Date(),
): OrderNextAction {
  if (order.paymentStatus === PaymentStatus.PAID) {
    return order.fulfillmentStatus === FulfillmentStatus.ADMIN_REVIEW
      ? "AWAIT_ADMIN_REVIEW"
      : "TRACK_ORDER";
  }

  if (
    order.paymentStatus === PaymentStatus.PENDING &&
    order.fulfillmentStatus === FulfillmentStatus.AWAITING_PAYMENT
  ) {
    if (latestAttempt?.status === PaymentAttemptStatus.ACTIVE && latestAttempt.authorizationUrl) {
      return "CONTINUE_PAYMENT";
    }
    return "WAIT_FOR_CONFIRMATION";
  }

  if (
    (order.paymentStatus === PaymentStatus.FAILED ||
      order.paymentStatus === PaymentStatus.EXPIRED) &&
    order.fulfillmentStatus === FulfillmentStatus.AWAITING_PAYMENT &&
    now.getTime() < order.retryExpiresAt.getTime()
  ) {
    return "RETRY_PAYMENT";
  }

  return "NONE";
}

export function serializePaymentAttempt(attempt: {
  id: string;
  reference: string;
  amountKobo: number;
  currency: string;
  status: PaymentAttemptStatus;
  authorizationUrl: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
}): PaymentAttemptSummaryDTO {
  return {
    id: attempt.id,
    reference: attempt.reference,
    amountKobo: attempt.amountKobo,
    currency: attempt.currency,
    status: attempt.status,
    authorizationUrl: attempt.authorizationUrl,
    verifiedAt: attempt.verifiedAt ? attempt.verifiedAt.toISOString() : null,
    createdAt: attempt.createdAt.toISOString(),
  };
}

export function serializeOrderItem(item: {
  id: string;
  productId: string;
  productName: string;
  productImage: string;
  inventoryMode: InventoryMode;
  basePortionSize: number;
  portionUnit: string;
  portions: number;
  unitsRequired: number;
  unitPriceKobo: number;
  lineTotalKobo: number;
}): OrderItemDTO {
  return {
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    productImage: item.productImage,
    inventoryMode: item.inventoryMode,
    basePortionSize: item.basePortionSize,
    portionUnit: item.portionUnit,
    portions: item.portions,
    unitsRequired: item.unitsRequired,
    unitPriceKobo: item.unitPriceKobo,
    lineTotalKobo: item.lineTotalKobo,
  };
}

type OrderWithRelations = Prisma.OrderGetPayload<{
  include: {
    items: true;
    paymentAttempts: { orderBy: { createdAt: "desc" }; take: 1 };
    deliveryPartner: { select: { name: true; phone: true; avatar: true; vehicleType: true } };
  };
}>;

export function serializeOrderSummary(
  order: Prisma.OrderGetPayload<{
    include: {
      items: true;
      paymentAttempts: { orderBy: { createdAt: "desc" }; take: 1 };
    };
  }>,
): OrderSummaryDTO {
  const latestRaw = order.paymentAttempts[0] ?? null;
  const latestPaymentAttempt = latestRaw ? serializePaymentAttempt(latestRaw) : null;

  return {
    id: order.id,
    currency: order.currency,
    subtotalKobo: order.subtotalKobo,
    deliveryFeeKobo: order.deliveryFeeKobo,
    taxKobo: order.taxKobo,
    totalKobo: order.totalKobo,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    nextAction: computeNextAction(order, latestRaw),
    retryExpiresAt: order.retryExpiresAt.toISOString(),
    paidAt: order.paidAt ? order.paidAt.toISOString() : null,
    createdAt: order.createdAt.toISOString(),
    latestPaymentAttempt,
    items: order.items.map(serializeOrderItem),
  };
}

export function serializeOrderDetail(order: OrderWithRelations): OrderDetailDTO {
  const summary = serializeOrderSummary(order);
  const rawAddress = order.shippingAddress as unknown as ShippingAddressSnapshot;
  const statusHistory = Array.isArray(order.statusHistory)
    ? (order.statusHistory as unknown as StatusHistoryEntry[])
    : [];
  const rawLoc = order.liveLocation as { lat?: number; lng?: number } | null;

  return {
    ...summary,
    addressId: order.addressId,
    shippingAddress: {
      label: rawAddress.label,
      address: rawAddress.address,
      city: rawAddress.city,
      state: rawAddress.state,
      zip: rawAddress.zip,
      lat: rawAddress.lat ?? null,
      lng: rawAddress.lng ?? null,
    },
    adminReviewReason: order.adminReviewReason,
    statusHistory,
    deliveryPartner: order.deliveryPartner
      ? {
          name: order.deliveryPartner.name,
          phone: order.deliveryPartner.phone,
          avatar: order.deliveryPartner.avatar ?? null,
          vehicleType: order.deliveryPartner.vehicleType ?? null,
        }
      : null,
    deliveryOtp: order.deliveryOtp ?? null,
    liveLocation:
      rawLoc && typeof rawLoc.lat === "number" && typeof rawLoc.lng === "number"
        ? { lat: rawLoc.lat, lng: rawLoc.lng }
        : null,
  };
}

function buildCheckoutFingerprint(input: CheckoutInput): string {
  const canonicalItems = [...input.items]
    .sort((a, b) => a.productId.localeCompare(b.productId))
    .map((item) => ({ productId: item.productId, portions: item.portions }));

  const canonical =
    "addressId" in input
      ? {
          mode: "saved",
          addressId: input.addressId,
          items: canonicalItems,
        }
      : {
          mode: "inline",
          address: {
            label: input.address.label,
            address: input.address.address,
            city: input.address.city,
            state: input.address.state,
            zip: input.address.zip,
            isDefault: Boolean(input.saveAddress && input.address.isDefault),
          },
          saveAddress: Boolean(input.saveAddress),
          items: canonicalItems,
        };

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function appendHistory(
  current: Prisma.JsonValue,
  entry: StatusHistoryEntry,
): Prisma.InputJsonValue {
  const arr = Array.isArray(current) ? [...(current as unknown as StatusHistoryEntry[])] : [];
  arr.push(entry);
  return arr as unknown as Prisma.InputJsonValue;
}

function buildReference(orderId: string): string {
  const shortOrder = orderId.replace(/-/g, "").slice(0, 8);
  const rand = randomBytes(6).toString("hex");
  return `lg_${shortOrder}_${rand}`;
}

export async function createCheckout(params: {
  userId: string;
  idempotencyKey: string;
  input: CheckoutInput;
}): Promise<{ order: OrderDetailDTO; paymentAttempt: PaymentAttemptSummaryDTO }> {
  const { userId, idempotencyKey, input } = params;
  const fingerprint = buildCheckoutFingerprint(input);

  // Phase 1 (Tx 1): Lock user, check idempotency, validate address & products,
  // lock InventoryBalance in deterministic productId ASC order, reserve stock,
  // and create Order + OrderItems + StockReservations + PaymentAttempt(INITIALIZING).
  const phase1 = await prisma.$transaction(
    async (tx) => {
      const lockedUsers = await tx.$queryRaw<{ id: string; email: string }[]>`
        SELECT "id", "email" FROM "User" WHERE "id" = ${userId} FOR UPDATE
      `;
      if (lockedUsers.length === 0) {
        throw new CheckoutError(401, "Session expired");
      }
      const user = lockedUsers[0];

      const existingOrder = await tx.order.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey } },
        include: {
          items: true,
          paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
          deliveryPartner: { select: { name: true, phone: true, avatar: true, vehicleType: true } },
        },
      });

      if (existingOrder) {
        if (existingOrder.requestFingerprint !== fingerprint) {
          throw new CheckoutError(
            409,
            "This Idempotency-Key was already used with a different checkout request.",
          );
        }
        const latestAttempt = existingOrder.paymentAttempts[0];
        if (!latestAttempt) {
          throw new CheckoutError(500, "Existing order has no payment attempt.");
        }
        if (latestAttempt.status === PaymentAttemptStatus.INITIALIZING) {
          throw new CheckoutError(
            409,
            "Checkout initialization is already in progress. Please wait a moment and try again.",
            { orderId: existingOrder.id },
          );
        }
        if (latestAttempt.status === PaymentAttemptStatus.FAILED) {
          const activeHoldCount = await tx.stockReservation.count({
            where: {
              orderId: existingOrder.id,
              status: StockReservationStatus.ACTIVE,
            },
          });
          if (activeHoldCount > 0) {
            throw new CheckoutError(
              503,
              "Payment service is temporarily unavailable. Your order was created and stock is held.",
              { orderId: existingOrder.id, retryable: true },
            );
          }
          throw new CheckoutError(
            502,
            latestAttempt.failureReason || "Payment initialization failed. Please try again.",
            { orderId: existingOrder.id },
          );
        }
        return {
          replayed: true as const,
          order: serializeOrderDetail(existingOrder),
          paymentAttempt: serializePaymentAttempt(latestAttempt),
        };
      }

      // Resolve delivery address
      let linkedAddressId: string | null = null;
      let shippingAddress: ShippingAddressSnapshot;

      if ("addressId" in input) {
        const saved = await tx.address.findFirst({
          where: { id: input.addressId, userId },
        });
        if (!saved) {
          throw new CheckoutError(404, "Delivery address not found.");
        }
        linkedAddressId = saved.id;
        shippingAddress = {
          label: saved.label,
          address: saved.address,
          city: saved.city,
          state: saved.state,
          zip: saved.zip,
          lat: saved.lat ?? null,
          lng: saved.lng ?? null,
        };
      } else {
        const saveAddress = Boolean(input.saveAddress);
        const makeDefault = saveAddress && Boolean(input.address.isDefault);
        shippingAddress = {
          label: input.address.label,
          address: input.address.address,
          city: input.address.city,
          state: input.address.state,
          zip: input.address.zip,
          lat: null,
          lng: null,
        };

        if (saveAddress) {
          if (makeDefault) {
            await tx.address.updateMany({
              where: { userId, isDefault: true },
              data: { isDefault: false },
            });
          }
          const createdAddress = await tx.address.create({
            data: {
              userId,
              label: input.address.label,
              address: input.address.address,
              city: input.address.city,
              state: input.address.state,
              zip: input.address.zip,
              isDefault: makeDefault,
            },
          });
          linkedAddressId = createdAddress.id;
        }
      }

      // Sort items by productId ASC for deterministic locking (INV-2 / AD-2)
      const sortedItems = [...input.items].sort((a, b) => a.productId.localeCompare(b.productId));
      const sortedProductIds = sortedItems.map((i) => i.productId);

      const products = await tx.product.findMany({
        where: { id: { in: sortedProductIds } },
      });
      const productById = new Map(products.map((p) => [p.id, p]));

      for (const item of sortedItems) {
        const product = productById.get(item.productId);
        if (!product || !product.isActive) {
          throw new CheckoutError(404, "One or more selected products are no longer available.");
        }
      }

      // Lock InventoryBalance rows in deterministic productId ASC order
      const lockedBalances = await tx.$queryRaw<
        { id: string; productId: string; onHand: number; reserved: number }[]
      >`
        SELECT "id", "productId", "onHand", "reserved"
        FROM "InventoryBalance"
        WHERE "productId" = ANY(${sortedProductIds}::text[])
        ORDER BY "productId" ASC
        FOR UPDATE
      `;
      const balanceByProductId = new Map(lockedBalances.map((b) => [b.productId, b]));

      const preparedItems: {
        productId: string;
        productName: string;
        productImage: string;
        inventoryMode: InventoryMode;
        basePortionSize: number;
        portionUnit: string;
        portions: number;
        unitsRequired: number;
        unitPriceKobo: number;
        lineTotalKobo: number;
        balance: { id: string; onHand: number; reserved: number };
      }[] = [];

      let subtotalKobo = 0;

      for (const item of sortedItems) {
        const product = productById.get(item.productId)!;
        const balance = balanceByProductId.get(item.productId);
        const unitsRequired =
          product.inventoryMode === InventoryMode.BULK
            ? product.basePortionSize * item.portions
            : item.portions;

        const available = balance ? balance.onHand - balance.reserved : 0;
        if (!balance || available < unitsRequired) {
          throw new CheckoutError(
            409,
            `Insufficient stock for ${product.name}. Please adjust your cart and try again.`,
            { productId: product.id, productName: product.name, available, unitsRequired },
          );
        }

        const unitPriceKobo = product.priceKobo;
        const lineTotalKobo = unitPriceKobo * item.portions;
        subtotalKobo += lineTotalKobo;

        preparedItems.push({
          productId: product.id,
          productName: product.name,
          productImage: product.image,
          inventoryMode: product.inventoryMode,
          basePortionSize: product.basePortionSize,
          portionUnit: product.portionUnit,
          portions: item.portions,
          unitsRequired,
          unitPriceKobo,
          lineTotalKobo,
          balance,
        });
      }

      const settings = await getDeliverySettings(tx);
      const deliveryFeeKobo = calculateDeliveryFeeKobo(subtotalKobo, settings);
      const taxKobo = 0;
      const totalKobo = subtotalKobo + deliveryFeeKobo + taxKobo;

      const now = new Date();
      const orderId = randomUUID();
      const batchId = randomUUID();
      const expiresAt = new Date(now.getTime() + RESERVATION_HOLD_MS);
      const retryExpiresAt = new Date(now.getTime() + RETRY_WINDOW_MS);
      const reference = buildReference(orderId);

      const initialHistory: StatusHistoryEntry[] = [
        {
          paymentStatus: PaymentStatus.PENDING,
          fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
          note: "Order created; stock reserved for 30 minutes awaiting card payment.",
          timestamp: now.toISOString(),
        },
      ];

      await tx.order.create({
        data: {
          id: orderId,
          userId,
          addressId: linkedAddressId,
          shippingAddress: shippingAddress as unknown as Prisma.InputJsonValue,
          currency: "NGN",
          paymentMethod: "card",
          subtotalKobo,
          deliveryFeeKobo,
          taxKobo,
          totalKobo,
          paymentStatus: PaymentStatus.PENDING,
          fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
          idempotencyKey,
          requestFingerprint: fingerprint,
          retryExpiresAt,
          statusHistory: initialHistory as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.orderItem.createMany({
        data: preparedItems.map((item) => ({
          orderId,
          productId: item.productId,
          productName: item.productName,
          productImage: item.productImage,
          inventoryMode: item.inventoryMode,
          basePortionSize: item.basePortionSize,
          portionUnit: item.portionUnit,
          portions: item.portions,
          unitsRequired: item.unitsRequired,
          unitPriceKobo: item.unitPriceKobo,
          lineTotalKobo: item.lineTotalKobo,
        })),
      });

      for (const item of preparedItems) {
        const nextReserved = item.balance.reserved + item.unitsRequired;
        const nextAvailable = item.balance.onHand - nextReserved;

        await tx.inventoryBalance.update({
          where: { id: item.balance.id },
          data: { reserved: nextReserved },
        });
        await tx.product.update({
          where: { id: item.productId },
          data: { stock: nextAvailable },
        });
        await tx.stockReservation.create({
          data: {
            batchId,
            orderId,
            inventoryBalanceId: item.balance.id,
            productId: item.productId,
            quantity: item.unitsRequired,
            status: StockReservationStatus.ACTIVE,
            expiresAt,
          },
        });
      }

      const attempt = await tx.paymentAttempt.create({
        data: {
          orderId,
          idempotencyKey,
          requestFingerprint: fingerprint,
          provider: "PAYSTACK",
          reference,
          amountKobo: totalKobo,
          currency: "NGN",
          status: PaymentAttemptStatus.INITIALIZING,
          reconcileUntil: retryExpiresAt,
        },
      });

      return {
        replayed: false as const,
        orderId,
        paymentAttemptId: attempt.id,
        reference: attempt.reference,
        totalKobo,
        userEmail: user.email,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  if (phase1.replayed) {
    return {
      order: phase1.order,
      paymentAttempt: phase1.paymentAttempt,
    };
  }

  // External HTTP call to Paystack outside any DB transaction (AD-5)
  const clientUrl = (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/$/, "");
  const callbackUrl = `${clientUrl}/checkout/return?orderId=${phase1.orderId}`;

  try {
    const initialized = await initializeTransaction({
      email: phase1.userEmail,
      amountKobo: phase1.totalKobo,
      reference: phase1.reference,
      callbackUrl,
      metadata: {
        orderId: phase1.orderId,
        paymentAttemptId: phase1.paymentAttemptId,
        userId,
      },
    });

    // Phase 2 (Tx 2): Activate PaymentAttempt
    const result = await prisma.$transaction(
      async (tx) => {
        const updatedAttempt = await tx.paymentAttempt.update({
          where: { id: phase1.paymentAttemptId },
          data: {
            status: PaymentAttemptStatus.ACTIVE,
            authorizationUrl: initialized.authorizationUrl,
            accessCode: initialized.accessCode,
            providerStatus: "pending",
          },
        });

        const fullOrder = await tx.order.findUniqueOrThrow({
          where: { id: phase1.orderId },
          include: {
            items: true,
            paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
            deliveryPartner: { select: { name: true, phone: true, avatar: true, vehicleType: true } },
          },
        });

        return {
          order: serializeOrderDetail(fullOrder),
          paymentAttempt: serializePaymentAttempt(updatedAttempt),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    console.info(
      JSON.stringify({
        event: "checkout.initialized",
        orderId: phase1.orderId,
        paymentAttemptId: phase1.paymentAttemptId,
        reference: phase1.reference,
        totalKobo: phase1.totalKobo,
      }),
    );

    return result;
  } catch (error) {
    const isRetryable = error instanceof PaystackError ? error.retryable : false;
    const failureReason =
      error instanceof Error ? error.message : "Failed to initialize Paystack transaction.";

    await prisma.$transaction(
      async (tx) => {
        const lockedOrders = await tx.$queryRaw<{ id: string; statusHistory: Prisma.JsonValue }[]>`
          SELECT "id", "statusHistory" FROM "Order" WHERE "id" = ${phase1.orderId} FOR UPDATE
        `;
        if (lockedOrders.length === 0) return;

        const now = new Date();

        if (!isRetryable) {
          // Paystack 4xx: release stock holds immediately
          const activeReservations = await tx.stockReservation.findMany({
            where: { orderId: phase1.orderId, status: StockReservationStatus.ACTIVE },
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
            const balanceMap = new Map(lockedBalances.map((b) => [b.productId, b]));

            for (const res of activeReservations) {
              const balance = balanceMap.get(res.productId);
              if (balance) {
                const nextReserved = Math.max(0, balance.reserved - res.quantity);
                const nextAvailable = balance.onHand - nextReserved;
                await tx.inventoryBalance.update({
                  where: { id: balance.id },
                  data: { reserved: nextReserved },
                });
                await tx.product.update({
                  where: { id: res.productId },
                  data: { stock: nextAvailable },
                });
              }
              await tx.stockReservation.update({
                where: { id: res.id },
                data: { status: StockReservationStatus.RELEASED, releasedAt: now },
              });
            }
          }
        }

        await tx.paymentAttempt.update({
          where: { id: phase1.paymentAttemptId },
          data: {
            status: PaymentAttemptStatus.FAILED,
            failureReason,
          },
        });

        await tx.order.update({
          where: { id: phase1.orderId },
          data: {
            paymentStatus: PaymentStatus.FAILED,
            statusHistory: appendHistory(lockedOrders[0].statusHistory, {
              paymentStatus: PaymentStatus.FAILED,
              fulfillmentStatus: FulfillmentStatus.AWAITING_PAYMENT,
              note: isRetryable
                ? "Payment gateway temporarily unavailable; stock hold kept for retry."
                : "Payment initialization rejected by Paystack; stock hold released.",
              timestamp: now.toISOString(),
            }),
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    console.error(
      JSON.stringify({
        event: "checkout.paystack_init_failed",
        orderId: phase1.orderId,
        paymentAttemptId: phase1.paymentAttemptId,
        reference: phase1.reference,
        retryable: isRetryable,
        reason: failureReason,
      }),
    );

    if (isRetryable) {
      throw new CheckoutError(
        503,
        "Payment service is temporarily unavailable. Your order was created and stock is held.",
        { orderId: phase1.orderId, retryable: true },
      );
    }

    throw new CheckoutError(
      502,
      "Payment initialization failed. Please try again.",
      { orderId: phase1.orderId },
    );
  }
}
