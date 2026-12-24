-- Refund, tutup periode, audit log, yield resep, deeplink dompet digital

ALTER TABLE "Order" ADD COLUMN "refundedAt" TIMESTAMP(3),
ADD COLUMN "refundTotal" DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE "Payment" ADD COLUMN "deeplinkUrl" TEXT;

ALTER TABLE "BomLine" ADD COLUMN "yieldFactor" DOUBLE PRECISION NOT NULL DEFAULT 1;

CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "refundNo" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'CASH',
    "restock" BOOLEAN NOT NULL DEFAULT true,
    "approvedBy" TEXT,
    "createdBy" TEXT,
    "journalNo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PeriodClosing" (
    "id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "closedBy" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,

    CONSTRAINT "PeriodClosing_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT,
    "branchId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Refund_refundNo_key" ON "Refund"("refundNo");
CREATE INDEX "Refund_branchId_createdAt_idx" ON "Refund"("branchId", "createdAt");
CREATE UNIQUE INDEX "PeriodClosing_period_scope_key" ON "PeriodClosing"("period", "scope");
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
