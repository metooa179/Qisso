-- Rewarded-ad server-side verification (PRD §31) and Meera's transcript (§26).
ALTER TABLE "AdRewardClaim" ADD COLUMN "nonce" TEXT;
ALTER TABLE "AdRewardClaim" ADD COLUMN "transactionId" TEXT;
ALTER TABLE "AdRewardClaim" ADD COLUMN "rewardAmount" INTEGER;
ALTER TABLE "AdRewardClaim" ADD COLUMN "verifiedAt" DATETIME;

CREATE UNIQUE INDEX "AdRewardClaim_nonce_key" ON "AdRewardClaim"("nonce");
CREATE UNIQUE INDEX "AdRewardClaim_transactionId_key" ON "AdRewardClaim"("transactionId");
CREATE INDEX "AdRewardClaim_userId_chapterId_idx" ON "AdRewardClaim"("userId", "chapterId");

CREATE TABLE "MeeraTurn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'hi',
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "escalate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MeeraTurn_userId_createdAt_idx" ON "MeeraTurn"("userId", "createdAt");
