-- PRD §26: notification centre. Readers get per-category switches for the inbox
-- and for push, comments gain replies, and each admin campaign records how many
-- devices Expo actually accepted.

CREATE TABLE "NotificationPreference" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "categories" TEXT NOT NULL DEFAULT '{}',
    "pushEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Broadcast predates the migration history (it was introduced with db push), so a
-- replay from scratch has to create it before the new column lands.
CREATE TABLE IF NOT EXISTS "Broadcast" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "href" TEXT,
    "segment" TEXT NOT NULL DEFAULT 'all',
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "Broadcast_createdAt_idx" ON "Broadcast"("createdAt");

ALTER TABLE "Broadcast" ADD COLUMN "pushed" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Comment" ADD COLUMN "parentId" TEXT;
ALTER TABLE "PostComment" ADD COLUMN "parentId" TEXT;

CREATE INDEX "Comment_parentId_idx" ON "Comment"("parentId");
CREATE INDEX "PostComment_parentId_idx" ON "PostComment"("parentId");

-- SQLite cannot add a foreign key to an existing table, so the reply links are
-- enforced in Prisma; deleting a parent comment still cascades through the ORM.
