-- CreateEnum
CREATE TYPE "InventoryMode" AS ENUM ('PREPACKED', 'BULK');

-- AlterTable
ALTER TABLE "Product"
ADD COLUMN "sku" TEXT,
ADD COLUMN "priceKobo" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN "inventoryMode" "InventoryMode" NOT NULL DEFAULT 'PREPACKED',
ADD COLUMN "basePortionSize" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "portionUnit" TEXT NOT NULL DEFAULT 'piece';

-- Backfill priceKobo from legacy price column
UPDATE "Product"
SET "priceKobo" = GREATEST(1, ROUND("price" * 100)::INTEGER);

-- Enforce INV-1 constraints on Product
ALTER TABLE "Product"
ADD CONSTRAINT "Product_priceKobo_positive_check" CHECK ("priceKobo" > 0),
ADD CONSTRAINT "Product_basePortionSize_positive_check" CHECK ("basePortionSize" > 0),
ADD CONSTRAINT "Product_bulk_portionUnit_check" CHECK ("inventoryMode" <> 'BULK' OR "portionUnit" IN ('g', 'ml'));

-- CreateIndex
CREATE UNIQUE INDEX "Product_sku_key" ON "Product"("sku");

-- CreateTable
CREATE TABLE "InventoryBalance" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "onHand" INTEGER NOT NULL DEFAULT 0,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryBalance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InventoryBalance_onHand_reserved_check" CHECK ("reserved" >= 0 AND "onHand" >= "reserved")
);

-- CreateIndex
CREATE UNIQUE INDEX "InventoryBalance_productId_key" ON "InventoryBalance"("productId");

-- Backfill InventoryBalance for any existing Product rows
INSERT INTO "InventoryBalance" ("id", "productId", "onHand", "reserved", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", GREATEST(0, COALESCE("stock", 0)), 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Product"
ON CONFLICT ("productId") DO NOTHING;

-- CreateTable
CREATE TABLE "StockAdjustment" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "previousOnHand" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "newOnHand" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockAdjustment_productId_createdAt_idx" ON "StockAdjustment"("productId", "createdAt");

-- CreateIndex
CREATE INDEX "StockAdjustment_adminUserId_idx" ON "StockAdjustment"("adminUserId");

-- AddForeignKey
ALTER TABLE "InventoryBalance" ADD CONSTRAINT "InventoryBalance_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
