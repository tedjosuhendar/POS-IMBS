-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "expireAt" TIMESTAMP(3),
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedBy" TEXT;

-- CreateIndex
CREATE INDEX "Order_expireAt_idx" ON "Order"("expireAt");

