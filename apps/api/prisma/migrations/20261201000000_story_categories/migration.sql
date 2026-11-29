-- CreateTable
CREATE TABLE "StoryCategory" (
    "storyId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "rank" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("storyId", "slug"),
    CONSTRAINT "StoryCategory_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "StoryCategory_slug_storyId_idx" ON "StoryCategory"("slug", "storyId");

-- Backfill: every story already filed under one shelf keeps it as its first of three.
INSERT INTO "StoryCategory" ("storyId", "slug", "rank")
SELECT "id", "category", 0 FROM "Story";
