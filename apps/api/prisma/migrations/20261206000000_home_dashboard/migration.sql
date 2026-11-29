-- Sponsored placements: an admin marks a story as paid, the label rides with it.
ALTER TABLE "Story" ADD COLUMN "sponsored" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Story" ADD COLUMN "sponsorName" TEXT;

CREATE INDEX "Story_sponsored_idx" ON "Story"("sponsored");

-- The reader's own arrangement of the home screen.
CREATE TABLE "HomePreference" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "hiddenSections" TEXT NOT NULL DEFAULT '',
    "interests" TEXT NOT NULL DEFAULT '',
    "languages" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "HomePreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "HomePreference_userId_key" ON "HomePreference"("userId");
