-- PRD §27: a reader's own shelves. The library (continue reading) and the
-- history already existed; this adds the named lists a reader builds by hand.

CREATE TABLE "ReadingList" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ReadingList_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ReadingListItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "listId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReadingListItem_listId_fkey" FOREIGN KEY ("listId") REFERENCES "ReadingList" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ReadingListItem_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ReadingList_userId_updatedAt_idx" ON "ReadingList"("userId", "updatedAt");
CREATE INDEX "ReadingListItem_listId_addedAt_idx" ON "ReadingListItem"("listId", "addedAt");
CREATE UNIQUE INDEX "ReadingListItem_listId_storyId_key" ON "ReadingListItem"("listId", "storyId");
