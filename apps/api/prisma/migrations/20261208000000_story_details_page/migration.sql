-- PRD §11: a reader's own shelf, separate from read progress.
CREATE TABLE "SavedStory" (
    "userId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("userId", "storyId"),
    CONSTRAINT "SavedStory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SavedStory_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SavedStory_userId_createdAt_idx" ON "SavedStory"("userId", "createdAt");

-- PRD §11 lifecycle. The old three states map onto the new seven:
-- PUBLISHED becomes ONGOING (still being written) and ARCHIVED becomes REMOVED.
UPDATE "Story" SET "status" = 'ONGOING' WHERE "status" = 'PUBLISHED';
UPDATE "Story" SET "status" = 'REMOVED' WHERE "status" = 'ARCHIVED';
