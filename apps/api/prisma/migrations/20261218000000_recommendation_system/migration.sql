-- PRD §29: the admin's recommendation rules and the impression log the fairness
-- report reads. Stories, reads and follows already live in their own tables;
-- recommendations read them and never copy them.

CREATE TABLE IF NOT EXISTS "RecommendationRule" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "enabledRails" TEXT NOT NULL DEFAULT '',
    "historyWeight" INTEGER NOT NULL DEFAULT 30,
    "categoryWeight" INTEGER NOT NULL DEFAULT 25,
    "languageWeight" INTEGER NOT NULL DEFAULT 15,
    "trendingWeight" INTEGER NOT NULL DEFAULT 20,
    "newWriterBoost" INTEGER NOT NULL DEFAULT 25,
    "newWriterDays" INTEGER NOT NULL DEFAULT 30,
    "explorationPercent" INTEGER NOT NULL DEFAULT 20,
    "maxPerAuthor" INTEGER NOT NULL DEFAULT 2,
    "diversityPercent" INTEGER NOT NULL DEFAULT 50,
    "trendingWindowDays" INTEGER NOT NULL DEFAULT 14,
    "updatedAt" DATETIME NOT NULL,
    "updatedById" TEXT,
    CONSTRAINT "RecommendationRule_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "RecommendationImpression" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "rail" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "newWriter" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecommendationImpression_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecommendationImpression_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "RecommendationImpression_createdAt_idx" ON "RecommendationImpression"("createdAt");
CREATE INDEX IF NOT EXISTS "RecommendationImpression_rail_createdAt_idx" ON "RecommendationImpression"("rail", "createdAt");
CREATE INDEX IF NOT EXISTS "RecommendationImpression_userId_createdAt_idx" ON "RecommendationImpression"("userId", "createdAt");
