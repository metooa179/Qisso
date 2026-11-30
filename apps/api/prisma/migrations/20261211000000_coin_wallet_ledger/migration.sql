-- PRD §15: the wallet ledger becomes the only story of a balance, and admin
-- review of a movement is recorded on the row itself.

ALTER TABLE "CoinTransaction" ADD COLUMN "reviewedById" TEXT;
ALTER TABLE "CoinTransaction" ADD COLUMN "reviewVerdict" TEXT;
ALTER TABLE "CoinTransaction" ADD COLUMN "reviewNote" TEXT;
ALTER TABLE "CoinTransaction" ADD COLUMN "reviewedAt" DATETIME;

-- The old free-form type becomes the declared admin-adjustment kind.
UPDATE "CoinTransaction" SET "type" = 'ADMIN_ADJUSTMENT' WHERE "type" = 'ADJUSTMENT';

CREATE INDEX "CoinTransaction_type_createdAt_idx" ON "CoinTransaction"("type", "createdAt");
CREATE INDEX "CoinTransaction_reference_idx" ON "CoinTransaction"("reference");
