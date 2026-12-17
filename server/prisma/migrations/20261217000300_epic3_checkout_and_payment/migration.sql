-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FulfillmentStatus" AS ENUM ('AWAITING_PAYMENT', 'CONFIRMED', 'ADMIN_REVIEW', 'ASSIGNED', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockReservationStatus" AS ENUM ('ACTIVE', 'COMMITTED', 'RELEASED');

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('INITIALIZING', 'ACTIVE', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "PaymentEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- Ensure pre-launch prototype Order rows and InventoryBalance rows satisfy new constraints
DELETE FROM "Order";
UPDATE "InventoryBalance"
SET "onHand" = GREATEST("onHand", 0),
    "reserved" = LEAST(GREATEST("reserved", 0), GREATEST("onHand", 0));

-- DropForeignKey
ALTER TABLE "Order" DROP CONSTRAINT "Order_userId_fkey";

-- AlterTable
ALTER TABLE "Order"
  DROP COLUMN "items",
  DROP COLUMN "subtotal",
  DROP COLUMN "deliveryFee",
  DROP COLUMN "tax",
  DROP COLUMN "total",
  DROP COLUMN "status",
  DROP COLUMN "isPaid",
  ADD COLUMN "addressId" TEXT,
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'NGN',
  ADD COLUMN "subtotalKobo" INTEGER NOT NULL,
  ADD COLUMN "deliveryFeeKobo" INTEGER NOT NULL,
  ADD COLUMN "taxKobo" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "totalKobo" INTEGER NOT NULL,
  ADD COLUMN "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "fulfillmentStatus" "FulfillmentStatus" NOT NULL DEFAULT 'AWAITING_PAYMENT',
  ADD COLUMN "idempotencyKey" TEXT NOT NULL,
  ADD COLUMN "requestFingerprint" TEXT NOT NULL,
  ADD COLUMN "retryExpiresAt" TIMESTAMP(3) NOT NULL,
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "adminReviewReason" TEXT;

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "productImage" TEXT NOT NULL,
    "inventoryMode" "InventoryMode" NOT NULL,
    "basePortionSize" INTEGER NOT NULL,
    "portionUnit" TEXT NOT NULL,
    "portions" INTEGER NOT NULL,
    "unitsRequired" INTEGER NOT NULL,
    "unitPriceKobo" INTEGER NOT NULL,
    "lineTotalKobo" INTEGER NOT NULL,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockReservation" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "inventoryBalanceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "StockReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "extendedAt" TIMESTAMP(3),
    "committedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestFingerprint" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'PAYSTACK',
    "reference" TEXT NOT NULL,
    "amountKobo" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "authorizationUrl" TEXT,
    "accessCode" TEXT,
    "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'INITIALIZING',
    "providerStatus" TEXT,
    "reconcileUntil" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'PAYSTACK',
    "eventType" TEXT NOT NULL,
    "providerEventKey" TEXT NOT NULL,
    "reference" TEXT,
    "paymentAttemptId" TEXT,
    "signatureValid" BOOLEAN NOT NULL,
    "payload" JSONB NOT NULL,
    "processingStatus" "PaymentEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliverySettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "flatFeeKobo" INTEGER NOT NULL DEFAULT 0,
    "freeDeliveryThresholdKobo" INTEGER,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliverySettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_userId_idempotencyKey_key" ON "Order"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_paymentStatus_retryExpiresAt_idx" ON "Order"("paymentStatus", "retryExpiresAt");

-- CreateIndex
CREATE INDEX "Order_fulfillmentStatus_createdAt_idx" ON "Order"("fulfillmentStatus", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OrderItem_orderId_productId_key" ON "OrderItem"("orderId", "productId");

-- CreateIndex
CREATE INDEX "OrderItem_productId_idx" ON "OrderItem"("productId");

-- CreateIndex
CREATE INDEX "StockReservation_orderId_status_idx" ON "StockReservation"("orderId", "status");

-- CreateIndex
CREATE INDEX "StockReservation_status_expiresAt_idx" ON "StockReservation"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "StockReservation_inventoryBalanceId_status_idx" ON "StockReservation"("inventoryBalanceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_reference_key" ON "PaymentAttempt"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_orderId_idempotencyKey_key" ON "PaymentAttempt"("orderId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "PaymentAttempt_orderId_createdAt_idx" ON "PaymentAttempt"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentAttempt_status_reconcileUntil_idx" ON "PaymentAttempt"("status", "reconcileUntil");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentEvent_provider_eventType_providerEventKey_key" ON "PaymentEvent"("provider", "eventType", "providerEventKey");

-- CreateIndex
CREATE INDEX "PaymentEvent_reference_idx" ON "PaymentEvent"("reference");

-- CreateIndex
CREATE INDEX "PaymentEvent_processingStatus_receivedAt_idx" ON "PaymentEvent"("processingStatus", "receivedAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_addressId_fkey" FOREIGN KEY ("addressId") REFERENCES "Address"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_inventoryBalanceId_fkey" FOREIGN KEY ("inventoryBalanceId") REFERENCES "InventoryBalance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_paymentAttemptId_fkey" FOREIGN KEY ("paymentAttemptId") REFERENCES "PaymentAttempt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverySettings" ADD CONSTRAINT "DeliverySettings_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce at most one active or initializing payable attempt per order
CREATE UNIQUE INDEX "PaymentAttempt_one_active_per_order_idx"
  ON "PaymentAttempt" ("orderId")
  WHERE "status" IN ('INITIALIZING', 'ACTIVE');

-- Enforce at most one active stock reservation per order and inventory balance
CREATE UNIQUE INDEX "StockReservation_one_active_per_order_balance_idx"
  ON "StockReservation" ("orderId", "inventoryBalanceId")
  WHERE "status" = 'ACTIVE';

-- InventoryBalance already enforces "reserved" >= 0 AND "onHand" >= "reserved"
-- via "InventoryBalance_onHand_reserved_check" from migration 20261217000000_catalog_inventory_portions.

-- Protect DeliverySettings singleton and non-negative values
ALTER TABLE "DeliverySettings"
  ADD CONSTRAINT "DeliverySettings_singleton_check"
  CHECK ("id" = 'default' AND "flatFeeKobo" >= 0 AND ("freeDeliveryThresholdKobo" IS NULL OR "freeDeliveryThresholdKobo" >= 0));

-- Seed default DeliverySettings row (0 NGN flat fee, no threshold)
INSERT INTO "DeliverySettings" ("id", "flatFeeKobo", "freeDeliveryThresholdKobo", "createdAt", "updatedAt")
VALUES ('default', 0, NULL, NOW(), NOW())
ON CONFLICT ("id") DO NOTHING;
