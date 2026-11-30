-- PRD §17: earnings now carry the story/chapter they came from, the split that
-- produced them, the refund clawback, and a PENDING → APPROVED → PAID lifecycle.
-- Money only becomes withdrawable once it is approved, so a refund window is
-- real instead of a promise.

ALTER TABLE "AuthorEarning" ADD COLUMN "storyId" TEXT;
ALTER TABLE "AuthorEarning" ADD COLUMN "chapterId" TEXT;
ALTER TABLE "AuthorEarning" ADD COLUMN "gatewayFeeCoins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AuthorEarning" ADD COLUMN "shareBps" INTEGER NOT NULL DEFAULT 7000;
ALTER TABLE "AuthorEarning" ADD COLUMN "refundCoins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AuthorEarning" ADD COLUMN "netCoins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AuthorEarning" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "AuthorEarning" ADD COLUMN "approvedAt" DATETIME;
ALTER TABLE "AuthorEarning" ADD COLUMN "paidAt" DATETIME;
ALTER TABLE "AuthorEarning" ADD COLUMN "payoutId" TEXT;
ALTER TABLE "AuthorEarning" ADD COLUMN "reservedAt" DATETIME;

-- Rows written before this migration had no clawback, so their net is their share.
UPDATE "AuthorEarning" SET "netCoins" = "authorCoins";

CREATE INDEX "AuthorEarning_authorId_status_idx" ON "AuthorEarning"("authorId", "status");
CREATE INDEX "AuthorEarning_storyId_idx" ON "AuthorEarning"("storyId");
CREATE INDEX "AuthorEarning_chapterId_idx" ON "AuthorEarning"("chapterId");

ALTER TABLE "PayoutRequest" ADD COLUMN "reviewNote" TEXT;
ALTER TABLE "PayoutRequest" ADD COLUMN "reviewedBy" TEXT;
ALTER TABLE "PayoutRequest" ADD COLUMN "reviewedAt" DATETIME;

-- Admin-owned commercial terms. One row, edited from /admin → पेआउट.
CREATE TABLE "RevenueSetting" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'global',
    "premiumShareBps" INTEGER NOT NULL DEFAULT 7000,
    "giftShareBps" INTEGER NOT NULL DEFAULT 7000,
    "adShareBps" INTEGER NOT NULL DEFAULT 6000,
    "gatewayFeeBps" INTEGER NOT NULL DEFAULT 236,
    "holdDays" INTEGER NOT NULL DEFAULT 7,
    "minPayoutCoins" INTEGER NOT NULL DEFAULT 100,
    "note" TEXT,
    "updatedBy" TEXT,
    "updatedAt" DATETIME NOT NULL
);
