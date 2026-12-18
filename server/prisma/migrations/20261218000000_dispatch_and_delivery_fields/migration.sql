-- AlterTable
ALTER TABLE "Order"
ADD COLUMN "assignedAt" TIMESTAMP(3),
ADD COLUMN "courierAcceptedAt" TIMESTAMP(3),
ADD COLUMN "deliveredAt" TIMESTAMP(3),
ADD COLUMN "otpFailedAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "otpLockedUntil" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Order_deliveryPartnerId_fulfillmentStatus_idx" ON "Order"("deliveryPartnerId", "fulfillmentStatus");
