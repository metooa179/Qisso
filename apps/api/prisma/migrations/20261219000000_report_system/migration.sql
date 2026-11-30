-- PRD §34: reports become a reviewed queue instead of a two-state flag.
-- A report now records who decided it and when, is searchable by its target, and
-- keeps both closed outcomes: RESOLVED (action taken) and REJECTED (no action).

ALTER TABLE "Report" ADD COLUMN "reviewedBy" TEXT;
ALTER TABLE "Report" ADD COLUMN "reviewedAt" DATETIME;

-- Old rows used DISMISSED/ACTIONED. The decision is the same; the vocabulary is not.
UPDATE "Report" SET "status" = 'REJECTED' WHERE "status" = 'DISMISSED';
UPDATE "Report" SET "status" = 'RESOLVED' WHERE "status" = 'ACTIONED';

CREATE INDEX IF NOT EXISTS "Report_targetType_targetId_idx" ON "Report"("targetType", "targetId");
CREATE INDEX IF NOT EXISTS "Report_reporterId_createdAt_idx" ON "Report"("reporterId", "createdAt");
