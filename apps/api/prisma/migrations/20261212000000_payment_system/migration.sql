-- PRD §16: a checkout records how it was routed, what the rail said when it
-- failed, and the refund request the buyer raised. Card data never lands here:
-- the gateway holds the instrument, this row holds only its reference.

ALTER TABLE "PaymentOrder" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR';
ALTER TABLE "PaymentOrder" ADD COLUMN "country" TEXT NOT NULL DEFAULT 'IN';
ALTER TABLE "PaymentOrder" ADD COLUMN "method" TEXT;
ALTER TABLE "PaymentOrder" ADD COLUMN "pendingAt" DATETIME;
ALTER TABLE "PaymentOrder" ADD COLUMN "failedAt" DATETIME;
ALTER TABLE "PaymentOrder" ADD COLUMN "failureCode" TEXT;
ALTER TABLE "PaymentOrder" ADD COLUMN "failureReason" TEXT;
ALTER TABLE "PaymentOrder" ADD COLUMN "refundRequestStatus" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "PaymentOrder" ADD COLUMN "refundRequestReason" TEXT;
ALTER TABLE "PaymentOrder" ADD COLUMN "refundRequestedAt" DATETIME;
ALTER TABLE "PaymentOrder" ADD COLUMN "refundDecidedAt" DATETIME;
ALTER TABLE "PaymentOrder" ADD COLUMN "refundDecidedBy" TEXT;
ALTER TABLE "PaymentOrder" ADD COLUMN "refundDecisionNote" TEXT;

CREATE INDEX "PaymentOrder_status_createdAt_idx" ON "PaymentOrder"("status", "createdAt");
CREATE INDEX "PaymentOrder_refundRequestStatus_createdAt_idx" ON "PaymentOrder"("refundRequestStatus", "createdAt");
CREATE INDEX "PaymentOrder_provider_createdAt_idx" ON "PaymentOrder"("provider", "createdAt");
