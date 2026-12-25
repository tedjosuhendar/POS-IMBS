-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "lastReconciledAt" TIMESTAMP(3),
ADD COLUMN     "reconcileNote" TEXT,
ADD COLUMN     "reconcileStatus" TEXT;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "gatewayRefundId" TEXT,
ADD COLUMN     "provider" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'DONE';

